import {
  checkoutAndPurgeRoom,
  getPropertyById,
  getRoomById,
  getRoomByPmsId,
  logAudit,
  saveRoom,
  updateRoomStay,
} from './db.js';
import type { Room, Stay } from './types.js';

export interface ParsedIcalEvent {
  uid?: string;
  summary: string;
  description?: string;
  checkIn: string; // YYYY-MM-DD
  checkOut: string; // YYYY-MM-DD
}

function parseIcalDate(raw: string): string | null {
  const cleaned = raw.trim().replace(/^.*:/, '');
  const match = cleaned.match(/^(\d{4})(\d{2})(\d{2})/);
  if (!match) return null;
  return `${match[1]}-${match[2]}-${match[3]}`;
}

export function parseIcalEvents(icsText: string): ParsedIcalEvent[] {
  // Unfold RFC 5545 folded lines (CRLF/LF followed by space or tab)
  const unfolded = icsText.replace(/\r?\n[ \t]/g, '');
  const lines = unfolded.split(/\r?\n/);

  const events: ParsedIcalEvent[] = [];
  let current: Partial<ParsedIcalEvent> | null = null;

  for (const line of lines) {
    if (line === 'BEGIN:VEVENT') {
      current = {};
      continue;
    }
    if (line === 'END:VEVENT') {
      if (current?.checkIn && current?.checkOut) {
        events.push({
          uid: current.uid,
          summary: current.summary || 'Reserved',
          description: current.description,
          checkIn: current.checkIn,
          checkOut: current.checkOut,
        });
      }
      current = null;
      continue;
    }
    if (!current) continue;

    if (line.startsWith('DTSTART')) {
      const dt = parseIcalDate(line);
      if (dt) current.checkIn = dt;
    } else if (line.startsWith('DTEND')) {
      const dt = parseIcalDate(line);
      if (dt) current.checkOut = dt;
    } else if (line.startsWith('SUMMARY')) {
      current.summary = line.slice(line.indexOf(':') + 1).trim();
    } else if (line.startsWith('DESCRIPTION')) {
      current.description = line.slice(line.indexOf(':') + 1).trim();
    } else if (line.startsWith('UID')) {
      current.uid = line.slice(line.indexOf(':') + 1).trim();
    }
  }

  return events;
}

export function extractGuestNameFromSummary(summary: string): string {
  const s = summary.trim();
  if (!s) return 'Valued Guest';
  // Ignore generic blocked/unavailable summaries from Airbnb/Booking
  if (/^(reserved|not available|blocked|airbnb \(not available\)|closed)$/i.test(s)) {
    return 'Valued Guest';
  }
  // Extract name from patterns like "Reserved - Adaobi Okafor" or "Booking: John Doe"
  const afterDash = s.match(/(?:reserved|booking|guest|stay)\s*[-:]\s*(.+)$/i);
  if (afterDash?.[1]) {
    return afterDash[1].trim().split(/\s+/)[0] || 'Valued Guest';
  }
  return s.split(/\s+/)[0] || 'Valued Guest';
}

export async function syncRoomIcal(
  roomId: string,
  actor = 'ical-sync',
  rawIcsOverride?: string
): Promise<{
  room: Room;
  updated: boolean;
  totalEvents: number;
  activeEvent: ParsedIcalEvent | null;
  statusMessage: string;
}> {
  const room = getRoomById(roomId);
  if (!room) throw new Error('Room not found');
  const property = getPropertyById(room.propertyId);
  if (!property) throw new Error('Property not found');

  let icsText = rawIcsOverride;
  if (!icsText) {
    if (!room.icalUrl) {
      throw new Error('No iCal URL configured for this room');
    }
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);
    const res = await fetch(room.icalUrl, {
      headers: { 'User-Agent': 'SmartHotelTV-iCalSync/1.0' },
      signal: controller.signal,
    });
    clearTimeout(timeout);
    if (!res.ok) {
      throw new Error(`iCal feed returned HTTP ${res.status}`);
    }
    icsText = await res.text();
  }

  const events = parseIcalEvents(icsText);
  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: property.timezone || 'UTC',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());

  // Find active reservation covering today (checkIn <= today <= checkOut)
  const activeEvent =
    events.find((ev) => ev.checkIn <= today && today <= ev.checkOut) || null;

  let updated = false;
  if (activeEvent) {
    const guestName = extractGuestNameFromSummary(activeEvent.summary);
    const existing = room.stay;
    const nextStay: Stay = {
      guestName:
        guestName === 'Valued Guest' && existing?.guestName
          ? existing.guestName
          : guestName,
      checkIn: activeEvent.checkIn,
      checkOut: activeEvent.checkOut,
      checkoutTime: existing?.checkoutTime || property.defaultCheckoutTime,
      customWelcomeNote: existing?.customWelcomeNote,
      status: 'active',
      modeOverride: existing?.modeOverride || 'auto',
      source: 'ical',
      occasion: existing?.occasion || {
        enabled: false,
        type: 'birthday',
        headline: '',
        message: '',
      },
    };
    room.stay = nextStay;
    updated = true;
  }

  const statusMessage = activeEvent
    ? `Synced active stay (${activeEvent.checkIn} → ${activeEvent.checkOut})`
    : `Synced ${events.length} event(s) — no active stay today`;

  room.lastIcalSyncAt = new Date().toISOString();
  room.lastIcalSyncStatus = statusMessage;
  saveRoom(room);

  logAudit({
    actor,
    action: 'ICAL_SYNC',
    roomId: room.id,
    propertyId: room.propertyId,
    details: statusMessage,
  });

  return {
    room,
    updated,
    totalEvents: events.length,
    activeEvent,
    statusMessage,
  };
}

export interface PmsWebhookPayload {
  provider?: 'cloudbeds' | 'mews' | 'opera' | 'generic';
  event: 'check_in' | 'update_stay' | 'check_out' | 'occasion';
  roomId?: string;
  pmsRoomId?: string;
  guestName?: string;
  checkIn?: string;
  checkOut?: string;
  checkoutTime?: string;
  customWelcomeNote?: string;
  occasion?: {
    enabled: boolean;
    type?: 'birthday' | 'anniversary' | 'honeymoon' | 'vip';
    headline?: string;
    message?: string;
    imageUrl?: string;
  };
}

export function processPmsWebhook(payload: PmsWebhookPayload): {
  room: Room;
  action: string;
} {
  const room = payload.roomId
    ? getRoomById(payload.roomId)
    : payload.pmsRoomId
      ? getRoomByPmsId(payload.pmsRoomId)
      : null;

  if (!room) {
    throw new Error(
      `No room matched roomId="${payload.roomId || ''}" or pmsRoomId="${payload.pmsRoomId || ''}"`
    );
  }

  const property = getPropertyById(room.propertyId);
  const actor = `pms:${payload.provider || 'generic'}`;

  if (payload.event === 'check_out') {
    const updated = checkoutAndPurgeRoom(room.id, actor)!;
    return { room: updated, action: 'check_out' };
  }

  const existing = room.stay;
  const today = new Date().toISOString().slice(0, 10);
  const tomorrow = new Date(Date.now() + 86400000).toISOString().slice(0, 10);

  const nextStay: Stay = {
    guestName: payload.guestName || existing?.guestName || 'Valued Guest',
    checkIn: payload.checkIn || existing?.checkIn || today,
    checkOut: payload.checkOut || existing?.checkOut || tomorrow,
    checkoutTime:
      payload.checkoutTime || existing?.checkoutTime || property?.defaultCheckoutTime || '11:00 AM',
    customWelcomeNote:
      payload.customWelcomeNote !== undefined
        ? payload.customWelcomeNote
        : existing?.customWelcomeNote,
    status: 'active',
    modeOverride: 'auto',
    source: 'pms',
    occasion: payload.occasion
      ? {
          enabled: payload.occasion.enabled,
          type: payload.occasion.type || 'birthday',
          headline:
            payload.occasion.headline ||
            `Happy Birthday, ${payload.guestName || existing?.guestName || 'Guest'}`,
          message: payload.occasion.message || '',
          imageUrl: payload.occasion.imageUrl,
        }
      : existing?.occasion || {
          enabled: false,
          type: 'birthday',
          headline: '',
          message: '',
        },
  };

  const updated = updateRoomStay(room.id, nextStay)!;
  logAudit({
    actor,
    action: `PMS_${payload.event.toUpperCase()}`,
    roomId: updated.id,
    propertyId: updated.propertyId,
    details: `Guest: ${nextStay.guestName} (${nextStay.checkIn} → ${nextStay.checkOut})`,
  });

  return { room: updated, action: payload.event };
}
