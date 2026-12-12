import {
  autoCheckoutGraceMs,
  checkoutAndPurgeRoom,
  getPropertyById,
  isStayPastCheckoutDeadline,
  listRooms,
  logAudit,
  resolveRoomMode,
} from './db.js';
import { syncRoomIcal } from './integrations.js';
import type { ResolvedScreenMode } from './types.js';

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
    if (!room.icalUrl) continue;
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

export function startBackgroundScheduler(broadcastRoomUpdate: Broadcast): { stop: () => void } {
  const DEADLINE_INTERVAL_MS = 60 * 1000; // checkout deadlines & mode boundaries: every minute
  const ICAL_INTERVAL_MS = 15 * 60 * 1000; // iCal feeds: every 15 minutes
  const swallow = (label: string) => (err: unknown) => {
    console.error(`[scheduler] ${label} failed:`, err instanceof Error ? err.message : err);
  };
  const deadlineTimer = setInterval(() => {
    runCheckoutDeadlineCycle(broadcastRoomUpdate, 'scheduler').catch(swallow('deadline cycle'));
  }, DEADLINE_INTERVAL_MS);
  const icalTimer = setInterval(() => {
    runMaintenanceCycle(broadcastRoomUpdate, 'scheduler').catch(swallow('maintenance cycle'));
  }, ICAL_INTERVAL_MS);
  // Run the deadline pass once at boot so a restart never leaves expired guests on screen.
  runCheckoutDeadlineCycle(broadcastRoomUpdate, 'scheduler:boot').catch(swallow('boot deadline cycle'));
  return {
    stop: () => {
      clearInterval(deadlineTimer);
      clearInterval(icalTimer);
    },
  };
}
