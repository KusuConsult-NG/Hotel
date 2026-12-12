import { checkoutAndPurgeRoom, getPropertyById, listRooms, logAudit } from './db.js';
import { syncRoomIcal } from './integrations.js';

export interface MaintenanceSummary {
  purgedRooms: string[];
  refreshedCheckoutRooms: string[];
  syncedIcalRooms: string[];
  errors: string[];
  ranAt: string;
}

export async function runMaintenanceCycle(
  broadcastRoomUpdate: (roomId: string, event?: string) => Promise<void>,
  actor = 'scheduler'
): Promise<MaintenanceSummary> {
  const rooms = listRooms();
  const purgedRooms: string[] = [];
  const refreshedCheckoutRooms: string[] = [];
  const syncedIcalRooms: string[] = [];
  const errors: string[] = [];

  for (const room of rooms) {
    const property = getPropertyById(room.propertyId);
    if (!property) continue;

    const today = new Intl.DateTimeFormat('en-CA', {
      timeZone: property.timezone || 'UTC',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());

    // 1. Auto-purge expired stays (> 1 day past checkout date) for guest privacy
    if (room.stay && room.stay.checkOut && room.stay.modeOverride === 'auto') {
      const checkOutDate = new Date(`${room.stay.checkOut}T00:00:00Z`).getTime();
      const todayDate = new Date(`${today}T00:00:00Z`).getTime();
      const daysPastCheckout = Math.floor((todayDate - checkOutDate) / (1000 * 60 * 60 * 24));

      if (daysPastCheckout >= 1) {
        checkoutAndPurgeRoom(room.id, `${actor}:auto-purge`);
        await broadcastRoomUpdate(room.id, 'update');
        purgedRooms.push(room.id);
      } else if (daysPastCheckout === 0) {
        // Refresh TVs on checkout morning so they transition automatically to Checkout Mode
        await broadcastRoomUpdate(room.id, 'update');
        refreshedCheckoutRooms.push(room.id);
      }
    }

    // 2. Sync any room configured with an Airbnb / Booking.com iCal feed
    if (room.icalUrl) {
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
  }

  logAudit({
    actor,
    action: 'MAINTENANCE_CYCLE',
    details: `Purged: ${purgedRooms.length}, Checkout refreshes: ${refreshedCheckoutRooms.length}, iCal synced: ${syncedIcalRooms.length}`,
  });

  return {
    purgedRooms,
    refreshedCheckoutRooms,
    syncedIcalRooms,
    errors,
    ranAt: new Date().toISOString(),
  };
}

export function startBackgroundScheduler(
  broadcastRoomUpdate: (roomId: string, event?: string) => Promise<void>
): NodeJS.Timeout {
  const INTERVAL_MS = 15 * 60 * 1000; // Every 15 minutes
  return setInterval(() => {
    runMaintenanceCycle(broadcastRoomUpdate, 'scheduler').catch(() => {
      // swallow scheduler errors to keep server alive
    });
  }, INTERVAL_MS);
}
