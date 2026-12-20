/**
 * Client channel-manager adapters (DEC-046): Hostaway and Guesty.
 *
 * Neither vendor sends "guest checked in" or "guest checked out". They send bookings,
 * often weeks ahead. So a booking becomes a reservation in status "created", tagged with
 * the vendor's id; the check-in pass activates it on its arrival day (property timezone)
 * and the existing checkout-deadline pass ends it. Cancelling a booking cancels the
 * reservation, which erases the guest (DEC-031).
 *
 * Only documented vendor fields are read. What is not documented is listed in
 * docs/API_SPECIFICATION.md ("Client channel managers") and marked BLOCKED until a
 * real client account confirms it.
 */
import crypto from 'node:crypto';
import {
  cancelReservation,
  checkInReservation,
  checkOutReservation,
  ConflictError,
  createGuest,
  createReservation,
  findReservationByExternalId,
  getPropertyById,
  getRoomByPmsId,
  hasConflictingReservation,
  listPendingExternalReservations,
  logAudit,
  setReservationExternal,
  updateGuest,
  updateReservation,
  isPropertyArchived,
} from './db.js';
import { computeCheckoutDeadline, localDateInZone } from './time.js';

export type ChannelProvider = 'hostaway' | 'guesty';

/** A vendor booking reduced to what the TV needs. */
export interface ChannelBooking {
  provider: ChannelProvider;
  /** Vendor reservation id. */
  bookingId: string;
  /** Vendor listing ids to match against a room's PMS room id, most specific first. */
  unitIds: string[];
  /** booked: confirmed stay. cancelled: no stay. ignored: not a confirmed stay (inquiry, hold, owner stay…). */
  state: 'booked' | 'cancelled' | 'ignored';
  vendorStatus: string;
  firstName?: string;
  checkIn?: string;
  checkOut?: string;
  checkoutTime?: string;
  /** Vendor event time (ISO), used to skip events older than the one already applied. */
  eventAt?: string;
}

export interface ChannelResult {
  action:
    | 'created'
    | 'updated'
    | 'checked_in'
    | 'cancelled'
    | 'checked_out'
    | 'ignored';
  reason?: string;
  reservationId?: string;
  roomId?: string;
  /** Rooms whose TVs must refresh. */
  changedRoomIds: string[];
}

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

function str(v: unknown): string | undefined {
  if (typeof v === 'string') return v.trim() || undefined;
  if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  return undefined;
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function firstNameOnly(v: unknown): string | undefined {
  // Data minimisation: the TV greets by first name, so nothing more is stored.
  const s = str(v);
  if (!s) return undefined;
  return s.split(/\s+/)[0].slice(0, 80);
}

// ---------------------------------------------------------------------------
// Hostaway
// ---------------------------------------------------------------------------

/** Hostaway reservation statuses (documented Reservation object) mapped to our states. */
const HOSTAWAY_BOOKED = new Set(['new', 'modified']);
const HOSTAWAY_CANCELLED = new Set([
  'cancelled',
  'declined',
  'expired',
  'inquiryDenied',
  'inquiryTimedout',
  'inquiryNotPossible',
]);

/**
 * Find the Hostaway Reservation object in a unified-webhook body. Hostaway documents the
 * Reservation object but not the envelope around it, so the documented object is looked
 * for in the likely places and recognised by its own fields.
 */
function findHostawayReservation(body: unknown): Record<string, unknown> | null {
  if (!isObject(body)) return null;
  const candidates = [body.data, body.payload, body.reservation, body.object, body];
  for (const c of candidates) {
    if (isObject(c) && c.id !== undefined && c.listingMapId !== undefined && typeof c.arrivalDate === 'string') {
      return c;
    }
  }
  return null;
}

export type ParsedWebhook = { booking: ChannelBooking } | { ignored: string };

export function parseHostawayWebhook(body: unknown): ParsedWebhook {
  const event = isObject(body) ? str(body.event) || str(body.eventType) || '' : '';
  if (/message|conversation/i.test(event)) return { ignored: `event "${event}" is not a reservation event` };
  const r = findHostawayReservation(body);
  if (!r) {
    const keys = isObject(body) ? Object.keys(body).slice(0, 20).join(', ') : typeof body;
    return { ignored: `no Hostaway reservation found in the payload (top-level keys: ${keys})` };
  }
  const status = str(r.status) || '';
  const state = HOSTAWAY_BOOKED.has(status) ? 'booked' : HOSTAWAY_CANCELLED.has(status) ? 'cancelled' : 'ignored';
  const hour = typeof r.checkOutTime === 'number' ? r.checkOutTime : Number.NaN;
  const checkoutTime =
    Number.isInteger(hour) && hour >= 0 && hour <= 23 ? `${String(hour).padStart(2, '0')}:00` : undefined;
  return {
    booking: {
      provider: 'hostaway',
      bookingId: str(r.id)!,
      unitIds: [str(r.listingMapId)].filter((x): x is string => !!x),
      state,
      vendorStatus: status,
      firstName: firstNameOnly(r.guestFirstName) || firstNameOnly(r.guestName),
      checkIn: str(r.arrivalDate),
      checkOut: str(r.departureDate),
      checkoutTime,
    },
  };
}

/** The password from an HTTP Basic Authorization header (Hostaway sends login/password this way). */
export function basicAuthPassword(header: string | undefined): string {
  if (!header || !/^Basic\s+/i.test(header)) return '';
  try {
    const decoded = Buffer.from(header.replace(/^Basic\s+/i, ''), 'base64').toString('utf8');
    const i = decoded.indexOf(':');
    return i >= 0 ? decoded.slice(i + 1) : '';
  } catch {
    return '';
  }
}

// ---------------------------------------------------------------------------
// Guesty
// ---------------------------------------------------------------------------

const GUESTY_CANCELLED = new Set(['canceled', 'cancelled', 'declined', 'expired', 'closed']);

/**
 * Guesty reservation webhooks. v2 events (`reservation.created.v2`, `reservation.updated.v2`)
 * carry `data` and `meta`; legacy events (`reservation.new`, `reservation.updated`, retired
 * by Guesty on 2027-03-01) carry the full `reservation`. v2 payloads have no guest name.
 */
export function parseGuestyWebhook(body: unknown): ParsedWebhook {
  if (!isObject(body)) return { ignored: 'payload is not a JSON object' };
  const event = str(body.event) || '';
  const meta = isObject(body.meta) ? body.meta : {};
  const lower = event.toLowerCase();
  if (lower === 'reservation.created.v2' || lower === 'reservation.updated.v2') {
    const d = isObject(body.data) ? body.data : null;
    if (!d) return { ignored: `${event} without a data object` };
    const status = str(d.status) || '';
    const stay = Array.isArray(d.stay) && isObject(d.stay[0]) ? d.stay[0] : {};
    const etd = str(stay.etd);
    const etdTime = etd && /T(\d{2}):(\d{2})/.exec(etd);
    return {
      booking: {
        provider: 'guesty',
        bookingId: str(d.reservationId) || '',
        // For a multi-unit listing Guesty puts the sub-unit in unitTypeId and the parent in unitId.
        unitIds: [str(d.unitTypeId), str(d.unitId)].filter((x, i, a): x is string => !!x && a.indexOf(x) === i),
        state: status === 'confirmed' ? 'booked' : GUESTY_CANCELLED.has(status) ? 'cancelled' : 'ignored',
        vendorStatus: status,
        checkIn: str(d.checkInDateLocalized),
        checkOut: str(d.checkOutDateLocalized),
        checkoutTime: etdTime ? `${etdTime[1]}:${etdTime[2]}` : undefined,
        eventAt: str(meta.publishedAt),
      },
    };
  }
  if (lower === 'reservation.new' || lower === 'reservation.updated') {
    const r = isObject(body.reservation) ? body.reservation : null;
    if (!r) return { ignored: `${event} without a reservation object` };
    const status = str(r.status) || '';
    return {
      booking: {
        provider: 'guesty',
        bookingId: str(r._id) || str(r.id) || '',
        unitIds: [str(r.listingId)].filter((x): x is string => !!x),
        state: status === 'confirmed' ? 'booked' : GUESTY_CANCELLED.has(status) ? 'cancelled' : 'ignored',
        vendorStatus: status,
        checkIn: str(r.checkInDateLocalized),
        checkOut: str(r.checkOutDateLocalized),
        eventAt: str(r.lastUpdatedAt),
      },
    };
  }
  return { ignored: `event "${event}" is not handled` };
}

/** Tolerance Svix uses for the signed timestamp. */
const SVIX_TOLERANCE_SECONDS = 300;

/**
 * Check a Svix signature (Guesty webhooks). Signed content is `${id}.${timestamp}.${body}`,
 * HMAC-SHA256 with the base64 secret after its `whsec_` prefix; the header holds one or more
 * space-separated `v1,<base64>` signatures.
 */
export function verifySvixSignature(
  secret: string,
  headers: { id?: string; timestamp?: string; signature?: string },
  rawBody: Buffer,
  now = Date.now()
): boolean {
  const { id, timestamp, signature } = headers;
  if (!id || !timestamp || !signature || !/^\d+$/.test(timestamp)) return false;
  const ts = Number(timestamp);
  if (Math.abs(now / 1000 - ts) > SVIX_TOLERANCE_SECONDS) return false;
  const key = Buffer.from(secret.trim().replace(/^whsec_/, ''), 'base64');
  if (key.length === 0) return false;
  const expected = Buffer.from(
    `v1,${crypto
      .createHmac('sha256', key)
      .update(Buffer.concat([Buffer.from(`${id}.${ts}.`), rawBody]))
      .digest('base64')}`
  );
  return signature.split(' ').some((candidate) => {
    const c = Buffer.from(candidate);
    return c.length === expected.length && crypto.timingSafeEqual(c, expected);
  });
}

/** A Svix secret: `whsec_` followed by base64 of at least 16 bytes. */
export function isValidSvixSecret(secret: unknown): secret is string {
  if (typeof secret !== 'string') return false;
  const m = /^whsec_([A-Za-z0-9+/=]+)$/.exec(secret.trim());
  return !!m && Buffer.from(m[1], 'base64').length >= 16;
}

// ---------------------------------------------------------------------------
// Shared booking engine
// ---------------------------------------------------------------------------

function propertyToday(propertyId: string, now: Date): string {
  return localDateInZone(now, getPropertyById(propertyId)?.timezone || 'UTC');
}

/** True when the stay has started (arrival day reached) and its checkout deadline has not passed. */
function isDueNow(propertyId: string, checkIn: string, checkOut: string, checkoutTime: string, now: Date): boolean {
  const property = getPropertyById(propertyId);
  if (!property) return false;
  if (checkIn > propertyToday(propertyId, now)) return false;
  const deadline = computeCheckoutDeadline(checkOut, checkoutTime, property.timezone, property.defaultCheckoutTime);
  return !deadline || deadline.getTime() > now.getTime();
}

/** Check in a due reservation; a room still holding another guest leaves it for the next pass. */
function tryActivate(reservationId: string, actor: string): { roomId: string } | null {
  try {
    const { room } = checkInReservation(reservationId, actor);
    return { roomId: room.id };
  } catch (err) {
    if (err instanceof ConflictError) return null;
    throw err;
  }
}

/**
 * Apply one vendor booking. Idempotent: the same booking sent twice (both vendors may
 * duplicate deliveries) leaves the same state.
 */
export function applyChannelBooking(propertyId: string, b: ChannelBooking, now = new Date()): ChannelResult {
  const actor = `channel:${b.provider}`;
  const ignored = (reason: string): ChannelResult => {
    logAudit({ actor, action: 'CHANNEL_BOOKING_IGNORED', propertyId, details: `${b.provider} ${b.bookingId}: ${reason}` });
    return { action: 'ignored', reason, changedRoomIds: [] };
  };
  if (!b.bookingId) return ignored('no reservation id');
  if (isPropertyArchived(propertyId)) return ignored('property is archived');

  const externalId = `${b.provider}:${b.bookingId}`;
  const existing = findReservationByExternalId(propertyId, externalId);
  const open = existing && (existing.status === 'created' || existing.status === 'checked_in') ? existing : null;

  if (open && b.eventAt && open.externalUpdatedAt && b.eventAt < open.externalUpdatedAt) {
    return ignored(`event from ${b.eventAt} is older than the one already applied (${open.externalUpdatedAt})`);
  }

  if (b.state === 'cancelled') {
    if (!open) return ignored(`status "${b.vendorStatus}" and no open reservation`);
    if (open.status === 'created') {
      cancelReservation(open.id, actor);
      return { action: 'cancelled', reservationId: open.id, roomId: open.roomId, changedRoomIds: [] };
    }
    const { room } = checkOutReservation(open.id, actor);
    return { action: 'checked_out', reservationId: open.id, roomId: open.roomId, changedRoomIds: room ? [room.id] : [] };
  }

  if (b.state === 'ignored') return ignored(`status "${b.vendorStatus}" is not a confirmed stay`);

  // booked
  if (!b.checkIn || !b.checkOut || !ISO_DAY.test(b.checkIn) || !ISO_DAY.test(b.checkOut)) {
    return ignored('booking has no arrival/departure date');
  }
  if (!open && existing?.status === 'checked_out') {
    // Late or repeated event after the stay ended: never bring an erased guest back.
    return ignored('the stay for this booking has already ended');
  }
  const room = b.unitIds.map((u) => getRoomByPmsId(u, propertyId)).find((r) => r) || null;
  if (!room) {
    // Answered 200, not an error: a client may have listings without a TV, and both
    // vendors disable an endpoint that keeps failing.
    return ignored(`no room has PMS room id ${b.unitIds.map((u) => `"${u}"`).join(' or ') || '(none)'}`);
  }
  const property = getPropertyById(propertyId);
  const checkoutTime = b.checkoutTime || property?.defaultCheckoutTime || '11:00 AM';
  const changed = new Set<string>();

  let reservationId: string;
  let action: ChannelResult['action'];

  if (open && open.roomId !== room.id) {
    // Moved to another listing: close the old reservation, then book the new room.
    if (open.status === 'created') cancelReservation(open.id, actor);
    else {
      const { room: purged } = checkOutReservation(open.id, actor);
      if (purged) changed.add(purged.id);
    }
  }

  if (open && open.roomId === room.id) {
    if (open.status === 'checked_in' && b.checkIn !== open.checkInDate) {
      // The arrival of a guest already in residence cannot move; only the departure is updated.
      updateReservation(open.id, { checkOutDate: b.checkOut, checkoutTime }, actor);
    } else {
      updateReservation(open.id, { checkInDate: b.checkIn, checkOutDate: b.checkOut, checkoutTime }, actor);
    }
    if (open.status === 'created' && b.firstName && b.firstName !== open.guestName?.split(' ')[0]) {
      updateGuest(open.guestId, { firstName: b.firstName });
    }
    if (open.status === 'checked_in') changed.add(room.id);
    reservationId = open.id;
    action = 'updated';
  } else {
    const today = propertyToday(propertyId, now);
    if (b.checkOut < today) return ignored('booking has already ended');
    if (hasConflictingReservation(room.id, b.checkIn, b.checkOut)) {
      throw new ConflictError(
        `Room ${room.roomNumber} already has a reservation overlapping ${b.checkIn} → ${b.checkOut}`
      );
    }
    const guest = createGuest({ propertyId, firstName: b.firstName || 'Guest' });
    const res = createReservation({
      propertyId,
      roomId: room.id,
      guestId: guest.id,
      checkInDate: b.checkIn,
      checkOutDate: b.checkOut,
      checkoutTime,
      source: 'pms',
    });
    reservationId = res.id;
    action = 'created';
    logAudit({
      actor,
      action: 'CHANNEL_BOOKING_CREATED',
      roomId: room.id,
      propertyId,
      details: `${b.provider} booking ${b.bookingId}: ${b.checkIn} → ${b.checkOut}`,
    });
  }
  setReservationExternal(reservationId, externalId, b.eventAt);

  const current = findReservationByExternalId(propertyId, externalId)!;
  if (current.status === 'created' && isDueNow(propertyId, current.checkInDate, current.checkOutDate, current.checkoutTime, now)) {
    const activated = tryActivate(current.id, actor);
    if (activated) {
      changed.add(activated.roomId);
      action = 'checked_in';
    }
  }
  return { action, reservationId, roomId: room.id, changedRoomIds: [...changed] };
}

/**
 * Check-in pass (runs with the minute scheduler): activates channel bookings whose arrival
 * day has come. Returns the rooms whose TVs must refresh.
 */
export function activateDueChannelBookings(now = new Date()): string[] {
  const rooms: string[] = [];
  for (const r of listPendingExternalReservations()) {
    if (isPropertyArchived(r.propertyId)) continue;
    const property = getPropertyById(r.propertyId);
    const deadline = property
      ? computeCheckoutDeadline(r.checkOutDate, r.checkoutTime, property.timezone, property.defaultCheckoutTime)
      : null;
    if (deadline && deadline.getTime() <= now.getTime()) {
      // Never activated (the room stayed occupied the whole time): close it and erase the guest.
      cancelReservation(r.id, 'scheduler:channel-expired');
      continue;
    }
    if (!isDueNow(r.propertyId, r.checkInDate, r.checkOutDate, r.checkoutTime, now)) continue;
    const activated = tryActivate(r.id, 'scheduler:channel-checkin');
    if (activated) rooms.push(activated.roomId);
  }
  return rooms;
}
