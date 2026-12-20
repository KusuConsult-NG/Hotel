import {
  autoCheckoutGraceMs,
  checkoutAndPurgeRoom,
  getPropertyById,
  isStayPastCheckoutDeadline,
  listRooms,
  logAudit,
  markStaleDevicesOffline,
  nextModeBoundary,
  resolveRoomMode,
  isPropertyArchived,
} from './db.js';
import { syncRoomIcal } from './integrations.js';
import { activateDueChannelBookings } from './channel-adapters.js';
import type { DeviceRecord, ResolvedScreenMode } from './types.js';

type Broadcast = (roomId: string, event?: string) => Promise<void>;

export interface MaintenanceSummary {
  purgedRooms: string[];
  refreshedCheckoutRooms: string[];
  modeChangedRooms: string[];
  syncedIcalRooms: string[];
  errors: string[];
  ranAt: string;
}

/** Last screen mode pushed per room, so a mode boundary (checkout day, occasion start,
 *  override expiry) is pushed to connected TVs within one deadline tick. */
const lastResolvedMode = new Map<string, ResolvedScreenMode>();

/** Record the mode a room was just pushed with (mutation paths), so the scheduler does not re-push it. */
export function noteRoomModePushed(roomId: string, mode: ResolvedScreenMode): void {
  lastResolvedMode.set(roomId, mode);
}

let rearmHook: (() => void) | null = null;

/**
 * Tell the running scheduler that schedules changed (new occasion, override, display
 * schedule, stay edit) so it re-computes the next boundary immediately.
 */
export function notifyScheduleChanged(): void {
  rearmHook?.();
}

/**
 * Deadline pass (runs every minute): purge every stay whose checkout deadline
 * (checkout date + checkout time, property timezone, + AUTO_CHECKOUT_GRACE_MINUTES)
 * has passed, regardless of its manual mode override (AUD-021/022), and push
 * mode changes to connected TVs.
 */
export async function runCheckoutDeadlineCycle(
  broadcastRoomUpdate: Broadcast,
  actor = 'scheduler',
  now = new Date()
): Promise<Pick<MaintenanceSummary, 'purgedRooms' | 'modeChangedRooms' | 'refreshedCheckoutRooms'>> {
  const purgedRooms: string[] = [];
  const modeChangedRooms: string[] = [];
  const refreshedCheckoutRooms: string[] = [];
  const graceMs = autoCheckoutGraceMs();

  // Channel-manager bookings (Hostaway, Guesty) whose arrival day has come (DEC-046).
  for (const roomId of activateDueChannelBookings(now)) {
    lastResolvedMode.delete(roomId);
    await broadcastRoomUpdate(roomId, 'update');
  }

  for (const room of listRooms()) {
    const property = getPropertyById(room.propertyId);
    if (!property) continue;

    if (room.stay && isStayPastCheckoutDeadline(room.stay, property, now, graceMs)) {
      checkoutAndPurgeRoom(room.id, `${actor}:checkout-deadline`);
      purgedRooms.push(room.id);
      lastResolvedMode.set(room.id, 'vacant');
      await broadcastRoomUpdate(room.id, 'update');
      continue;
    }

    const mode = resolveRoomMode(room, property, now);
    const previous = lastResolvedMode.get(room.id);
    lastResolvedMode.set(room.id, mode);
    if (previous !== undefined && previous !== mode) {
      modeChangedRooms.push(room.id);
      if (mode === 'checkout') refreshedCheckoutRooms.push(room.id);
      await broadcastRoomUpdate(room.id, 'update');
    }
  }

  if (purgedRooms.length > 0) {
    logAudit({
      actor,
      action: 'CHECKOUT_DEADLINE_PURGE',
      details: `Auto-checked-out ${purgedRooms.length} room(s) past their checkout deadline`,
    });
  }
  return { purgedRooms, modeChangedRooms, refreshedCheckoutRooms };
}

export async function runMaintenanceCycle(
  broadcastRoomUpdate: Broadcast,
  actor = 'scheduler'
): Promise<MaintenanceSummary> {
  const deadline = await runCheckoutDeadlineCycle(broadcastRoomUpdate, actor);
  const syncedIcalRooms: string[] = [];
  const errors: string[] = [];

  // Sync any room configured with an Airbnb / Booking.com iCal feed
  for (const room of listRooms()) {
    if (!room.icalUrl || isPropertyArchived(room.propertyId)) continue;
    try {
      const res = await syncRoomIcal(room.id, `${actor}:ical`);
      if (res.updated) {
        await broadcastRoomUpdate(room.id, 'update');
      }
      syncedIcalRooms.push(room.id);
    } catch (err) {
      errors.push(`${room.name}: ${err instanceof Error ? err.message : 'iCal sync failed'}`);
    }
  }

  logAudit({
    actor,
    action: 'MAINTENANCE_CYCLE',
    details: `Purged: ${deadline.purgedRooms.length}, Mode changes pushed: ${deadline.modeChangedRooms.length}, iCal synced: ${syncedIcalRooms.length}`,
  });

  return {
    ...deadline,
    syncedIcalRooms,
    errors,
    ranAt: new Date().toISOString(),
  };
}

/** Devices that missed DEVICE_OFFLINE_AFTER_MISSED heartbeats are marked offline (AUD-030). */
export function runDeviceSweep(now = new Date(), onDeviceOffline?: (device: DeviceRecord) => void): DeviceRecord[] {
  const offline = markStaleDevicesOffline(now);
  for (const device of offline) {
    logAudit({
      actor: 'scheduler',
      action: 'DEVICE_OFFLINE',
      propertyId: device.propertyId,
      roomId: device.roomId,
      details: `${device.name} missed its heartbeats (last ${device.lastHeartbeatAt || 'never'})`,
    });
    onDeviceOffline?.(device);
  }
  return offline;
}

export function startBackgroundScheduler(
  broadcastRoomUpdate: Broadcast,
  hooks: { onDeviceOffline?: (device: DeviceRecord) => void } = {}
): { stop: () => void } {
  // Mode boundaries (occasion start/end, override and schedule expiry, checkout day and
  // deadline) are pushed AT the boundary (AUD-027): a single timer is armed for the
  // earliest upcoming boundary across all rooms, capped at one minute as a safety net.
  const MAX_WAIT_MS = 60 * 1000;
  const BOUNDARY_SLACK_MS = 250; // evaluate just after the instant so the resolver sees the new state
  const ICAL_INTERVAL_MS = 15 * 60 * 1000; // iCal feeds: every 15 minutes
  const DEVICE_SWEEP_INTERVAL_MS = 30 * 1000; // offline detection granularity
  const swallow = (label: string) => (err: unknown) => {
    console.error(`[scheduler] ${label} failed:`, err instanceof Error ? err.message : err);
  };
  let stopped = false;
  let boundaryTimer: NodeJS.Timeout | null = null;
  let running = false;

  const arm = () => {
    if (stopped) return;
    if (boundaryTimer) clearTimeout(boundaryTimer);
    let wait = MAX_WAIT_MS;
    try {
      const next = nextModeBoundary(new Date(), MAX_WAIT_MS + BOUNDARY_SLACK_MS);
      if (next) wait = Math.max(0, next.getTime() - Date.now()) + BOUNDARY_SLACK_MS;
    } catch (err) {
      swallow('boundary computation')(err);
    }
    boundaryTimer = setTimeout(tick, Math.min(wait, MAX_WAIT_MS));
    boundaryTimer.unref?.();
  };
  const tick = () => {
    if (stopped) return;
    if (running) {
      arm();
      return;
    }
    running = true;
    runCheckoutDeadlineCycle(broadcastRoomUpdate, 'scheduler')
      .catch(swallow('deadline cycle'))
      .finally(() => {
        running = false;
        arm();
      });
  };

  const icalTimer = setInterval(() => {
    runMaintenanceCycle(broadcastRoomUpdate, 'scheduler').catch(swallow('maintenance cycle'));
  }, ICAL_INTERVAL_MS);
  icalTimer.unref?.();
  const deviceTimer = setInterval(() => {
    try {
      runDeviceSweep(new Date(), hooks.onDeviceOffline);
    } catch (err) {
      swallow('device sweep')(err);
    }
  }, DEVICE_SWEEP_INTERVAL_MS);
  deviceTimer.unref?.();
  rearmHook = arm;
  // Run the deadline pass once at boot so a restart never leaves expired guests on screen.
  running = true;
  runCheckoutDeadlineCycle(broadcastRoomUpdate, 'scheduler:boot')
    .catch(swallow('boot deadline cycle'))
    .finally(() => {
      running = false;
      arm();
    });
  return {
    stop: () => {
      stopped = true;
      if (boundaryTimer) clearTimeout(boundaryTimer);
      clearInterval(icalTimer);
      clearInterval(deviceTimer);
      if (rearmHook === arm) rearmHook = null;
    },
  };
}
