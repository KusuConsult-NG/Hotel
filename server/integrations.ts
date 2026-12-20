import dns from 'node:dns/promises';
import net from 'node:net';
import {
  checkoutAndPurgeRoom,
  getPropertyById,
  ConflictError,
  getRoomById,
  getRoomByPmsId,
  logAudit,
  saveRoom,
  updateRoomStay,
} from './db.js';
import { computeCheckoutDeadline, localDateInZone } from './time.js';
import type { Room, Stay } from './types.js';

// ---------- Safe outbound fetch for iCal feeds ----------
// Staff enter the feed URL, so the server must not be usable to reach internal services
// (cloud metadata, the database host, localhost admin ports) or to download unbounded data.

export const ICAL_MAX_BYTES = 2 * 1024 * 1024;
const ICAL_MAX_REDIRECTS = 3;

/** True for loopback, private, link-local, CGNAT, multicast, unspecified and similar ranges. */
export function isNonPublicAddress(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return (
      a === 0 || a === 10 || a === 127 || a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 192 && b === 0) ||
      (a === 198 && (b === 18 || b === 19))
    );
  }
  if (net.isIPv6(ip)) {
    const v = ip.toLowerCase();
    if (v === '::' || v === '::1') return true;
    const mapped = v.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return isNonPublicAddress(mapped[1]);
    return /^(fc|fd|fe8|fe9|fea|feb|ff)/.test(v);
  }
  return true;
}

function privateFeedsAllowed(): boolean {
  return process.env.ICAL_ALLOW_PRIVATE_HOSTS === '1' || process.env.NODE_ENV === 'development';
}

/** Reject URLs that are not http(s) or that resolve to a non-public address. */
export async function assertPublicFeedUrl(
  raw: string,
  lookup: (host: string) => Promise<Array<{ address: string }>> = (h) => dns.lookup(h, { all: true })
): Promise<URL> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error('iCal URL is not a valid URL');
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new Error('iCal URL must use https:// (or http://)');
  }
  if (url.username || url.password) throw new Error('iCal URL must not contain credentials');
  if (privateFeedsAllowed()) return url;
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const addresses = net.isIP(host) ? [{ address: host }] : await lookup(host);
  if (addresses.length === 0 || addresses.some((a) => isNonPublicAddress(a.address))) {
    throw new Error('iCal URL must point to a public internet address');
  }
  return url;
}

/** GET a public feed: redirects re-checked hop by hop, body capped at ICAL_MAX_BYTES. */
export async function fetchPublicFeed(rawUrl: string, timeoutMs = 8000): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    let url = await assertPublicFeedUrl(rawUrl);
    for (let hop = 0; ; hop++) {
      const res = await fetch(url, {
        headers: { 'User-Agent': 'SmartHotelTV-iCalSync/1.0', Accept: 'text/calendar, text/plain;q=0.9, */*;q=0.1' },
        redirect: 'manual',
        signal: controller.signal,
      });
      if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
        if (hop >= ICAL_MAX_REDIRECTS) throw new Error('iCal feed redirected too many times');
        url = await assertPublicFeedUrl(new URL(res.headers.get('location')!, url).toString());
        continue;
      }
      if (!res.ok) throw new Error(`iCal feed returned HTTP ${res.status}`);
      const declared = Number(res.headers.get('content-length') || 0);
      if (declared > ICAL_MAX_BYTES) throw new Error('iCal feed is too large');
      if (!res.body) return '';
      const reader = res.body.getReader();
      const chunks: Uint8Array[] = [];
      let total = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > ICAL_MAX_BYTES) {
          controller.abort();
          throw new Error('iCal feed is too large');
        }
        chunks.push(value);
      }
      return Buffer.concat(chunks).toString('utf8');
    }
  } finally {
    clearTimeout(timer);
  }
}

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
    icsText = await fetchPublicFeed(room.icalUrl);
  }

  const events = parseIcalEvents(icsText);
  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: property.timezone || 'UTC',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());

  // Find the booking covering today (checkIn <= today <= checkOut) whose checkout deadline
  // (property default checkout time, property timezone) has not passed yet. Without the
  // deadline check a purged guest would be re-created by the next sync on checkout day.
  const nowMs = Date.now();
  const activeEvent =
    events.find((ev) => {
      if (!(ev.checkIn <= today && today <= ev.checkOut)) return false;
      const deadline = computeCheckoutDeadline(
        ev.checkOut,
        property.defaultCheckoutTime,
        property.timezone,
        property.defaultCheckoutTime
      );
      return !deadline || deadline.getTime() > nowMs;
    }) || null;

  let updated = false;
  if (activeEvent) {
    const parsedName = extractGuestNameFromSummary(activeEvent.summary);
    const bookingId = `ical:${activeEvent.uid || `${activeEvent.checkIn}/${activeEvent.checkOut}/${activeEvent.summary}`}`;
    const existing = room.stay && room.stay.status === 'active' ? room.stay : null;
    const sameBooking =
      !!existing &&
      (existing.externalBookingId
        ? existing.externalBookingId === bookingId
        : existing.source === 'ical' &&
          existing.checkIn === activeEvent.checkIn &&
          existing.checkOut === activeEvent.checkOut);

    let nextStay: Stay;
    if (sameBooking && existing) {
      // Same booking: keep staff personalization (note, occasion, mode), refresh calendar fields.
      nextStay = {
        ...existing,
        externalBookingId: bookingId,
        guestName: parsedName === 'Valued Guest' ? existing.guestName : parsedName,
        checkIn: activeEvent.checkIn,
        checkOut: activeEvent.checkOut,
      };
      updated =
        nextStay.guestName !== existing.guestName ||
        nextStay.checkIn !== existing.checkIn ||
        nextStay.checkOut !== existing.checkOut ||
        existing.externalBookingId !== bookingId;
    } else {
      // New booking (AUD-012): build the stay from scratch. Nothing from the previous
      // guest (name, note, occasion, photos, token) may carry over; updateRoomStay purges it.
      nextStay = {
        externalBookingId: bookingId,
        guestName: parsedName,
        checkIn: activeEvent.checkIn,
        checkOut: activeEvent.checkOut,
        checkoutTime: property.defaultCheckoutTime,
        status: 'active',
        modeOverride: 'auto',
        source: 'ical',
        occasion: { enabled: false, type: 'birthday', headline: '', message: '' },
      };
      updated = true;
    }
    if (updated) {
      try {
        updateRoomStay(room.id, nextStay, actor);
      } catch (err) {
        // A feed booking that collides with another reservation (AUD-009/017 conflict engine)
        // is not applied; the sync status records why so staff can resolve it.
        const latest = getRoomById(room.id) || room;
        latest.lastIcalSyncAt = new Date().toISOString();
        latest.lastIcalSyncStatus = `Not applied: ${err instanceof Error ? err.message : 'sync error'}`;
        saveRoom(latest);
        throw err;
      }
    }
  }

  const statusMessage = activeEvent
    ? `Synced active stay (${activeEvent.checkIn} → ${activeEvent.checkOut})`
    : `Synced ${events.length} event(s) — no active stay today`;

  const latest = getRoomById(room.id) || room;
  latest.lastIcalSyncAt = new Date().toISOString();
  latest.lastIcalSyncStatus = statusMessage;
  saveRoom(latest);

  logAudit({
    actor,
    action: 'ICAL_SYNC',
    roomId: room.id,
    propertyId: room.propertyId,
    details: statusMessage,
  });

  return {
    room: latest,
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
  /** PMS booking/reservation id; used to tell a new guest from an update to the current one. */
  bookingId?: string;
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

export function processPmsWebhook(
  payload: PmsWebhookPayload,
  propertyId: string
): {
  room: Room;
  action: string;
} {
  // Rooms are resolved ONLY inside the property that owns the presented secret (AUD-003).
  let room: Room | null = null;
  if (payload.roomId) {
    const candidate = getRoomById(payload.roomId);
    room = candidate && candidate.propertyId === propertyId ? candidate : null;
  } else if (payload.pmsRoomId) {
    room = getRoomByPmsId(payload.pmsRoomId, propertyId);
  }

  if (!room) {
    throw new Error(
      `No room in this property matched roomId="${payload.roomId || ''}" or pmsRoomId="${payload.pmsRoomId || ''}"`
    );
  }

  const property = getPropertyById(room.propertyId);
  const actor = `pms:${payload.provider || 'generic'}`;
  const allowedEvents = ['check_in', 'update_stay', 'check_out', 'occasion'];
  if (!allowedEvents.includes(payload.event)) {
    throw new Error(`Unsupported PMS event "${String(payload.event)}"`);
  }

  const current = room.stay && room.stay.status === 'active' ? room.stay : null;
  // A bookingId that names another booking than the current stay is refused, so a late or
  // repeated event for a previous booking can never end or change the next guest's stay.
  const otherBooking = Boolean(
    payload.bookingId && current?.externalBookingId && current.externalBookingId !== `pms:${payload.bookingId}`
  );

  if (payload.event === 'check_out') {
    if (otherBooking) {
      throw new ConflictError('PMS bookingId does not match the active stay in this room; nothing was checked out');
    }
    const updated = checkoutAndPurgeRoom(room.id, actor)!;
    return { room: updated, action: 'check_out' };
  }

  const tz = property?.timezone || 'UTC';
  const today = localDateInZone(new Date(), tz);
  const tomorrow = localDateInZone(new Date(Date.now() + 86400000), tz);
  const blankOccasion = { enabled: false, type: 'birthday' as const, headline: '', message: '' };
  const occasionFromPayload = (name: string) =>
    payload.occasion
      ? {
          enabled: payload.occasion.enabled,
          type: payload.occasion.type || 'birthday',
          headline: payload.occasion.headline || `Happy Birthday, ${name}`,
          message: payload.occasion.message || '',
          imageUrl: payload.occasion.imageUrl,
        }
      : null;

  const existing = room.stay && room.stay.status === 'active' ? room.stay : null;
  let nextStay: Stay;

  if (payload.event === 'check_in' || !existing) {
    // A check-in is a new stay built ONLY from this payload (AUD-013). Any previous
    // guest's stay is purged by updateRoomStay unless it is the same booking.
    const guestName = payload.guestName || 'Valued Guest';
    nextStay = {
      externalBookingId: payload.bookingId ? `pms:${payload.bookingId}` : undefined,
      guestName,
      checkIn: payload.checkIn || today,
      checkOut: payload.checkOut || tomorrow,
      checkoutTime: payload.checkoutTime || property?.defaultCheckoutTime || '11:00 AM',
      customWelcomeNote: payload.customWelcomeNote,
      status: 'active',
      modeOverride: 'auto',
      source: 'pms',
      occasion: occasionFromPayload(guestName) || blankOccasion,
    };
  } else {
    // update_stay / occasion: amend the current guest's stay.
    if (otherBooking) {
      throw new ConflictError('PMS bookingId does not match the active stay in this room');
    }
    const guestName = payload.guestName || existing.guestName;
    nextStay = {
      ...existing,
      guestName,
      checkIn: payload.checkIn || existing.checkIn,
      checkOut: payload.checkOut || existing.checkOut,
      checkoutTime: payload.checkoutTime || existing.checkoutTime,
      customWelcomeNote:
        payload.customWelcomeNote !== undefined ? payload.customWelcomeNote : existing.customWelcomeNote,
      occasion: occasionFromPayload(guestName) || existing.occasion,
    };
  }

  const updated = updateRoomStay(room.id, nextStay, actor)!;
  logAudit({
    actor,
    action: `PMS_${payload.event.toUpperCase()}`,
    roomId: updated.id,
    propertyId: updated.propertyId,
    details: `Stay ${nextStay.checkIn} → ${nextStay.checkOut}`,
  });

  return { room: updated, action: payload.event };
}
