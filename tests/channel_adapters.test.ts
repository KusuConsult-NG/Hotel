/**
 * Client channel-manager adapters (DEC-046), HTTP level, with payloads shaped as the
 * vendors document them (Hostaway Reservation object; Guesty reservation v2 webhooks,
 * Svix-signed). These prove our handling of the documented formats. They do not prove
 * a live vendor account sends exactly this: that stays BLOCKED until a client account exists.
 *  - CH-HOSTAWAY-AUTH: Basic auth password must be the property PMS webhook secret.
 *  - CH-HOSTAWAY-FUTURE: a booking ahead of arrival is stored, the room stays vacant.
 *  - CH-HOSTAWAY-TODAY: a booking arriving today checks in; a duplicate delivery changes nothing.
 *  - CH-HOSTAWAY-CANCEL: a cancelled future booking is cancelled and its guest erased.
 *  - CH-HOSTAWAY-IGNORE: messages, unknown shapes, unconfirmed statuses and unmapped listings are answered 200 and change nothing.
 *  - CH-HOSTAWAY-ENDED: an event after the stay ended does not bring the guest back.
 *  - CH-GUESTY-SIGNATURE: missing secret, bad signature and stale timestamp are refused (401).
 *  - CH-GUESTY-V2: reservation.created.v2 for today checks in the sub-unit room, checkout time from etd.
 *  - CH-GUESTY-ORDER: an event older than the one applied is skipped.
 *  - CH-GUESTY-CANCEL-INHOUSE: cancelling an in-house booking ends the stay and purges the room.
 *  - CH-SCHEDULER: the check-in pass activates a booking on its arrival day and closes one never activated.
 *  - CH-ADMIN-SECRET: saving the Guesty secret needs a manager of that property; the secret is never returned.
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import type { Server } from 'node:http';
import { after, before, describe, it } from 'node:test';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hotel-tv-channel-'));
process.env.DB_PATH = path.join(tmpDir, 'channel.db');
process.env.UPLOADS_DIR = path.join(tmpDir, 'uploads');
process.env.JWT_SECRET = 'channel-adapter-test-jwt-secret-0123456789abc';
process.env.DEFAULT_ADMIN_PASSWORD = 'channel-bootstrap-admin-pass';
delete process.env.PMS_WEBHOOK_SECRET;

const { createApp } = await import('../server/index.js');
const db = await import('../server/db.js');
const time = await import('../server/time.js');
const channel = await import('../server/channel-adapters.js');

let server: Server;
let base = '';

async function api(method: string, url: string, opts: { body?: unknown; headers?: Record<string, string>; raw?: string } = {}) {
  const res = await fetch(`${base}${url}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
    body: opts.raw ?? (opts.body === undefined ? undefined : JSON.stringify(opts.body)),
  });
  return { status: res.status, body: (await res.json()) as Record<string, any> };
}

const basic = (password: string) => `Basic ${Buffer.from(`hotel:${password}`).toString('base64')}`;
const GUESTY_SECRET = `whsec_${crypto.randomBytes(24).toString('base64')}`;

function svixHeaders(raw: string, secret = GUESTY_SECRET, ts = Math.floor(Date.now() / 1000)) {
  const id = `msg_${crypto.randomBytes(6).toString('hex')}`;
  const key = Buffer.from(secret.replace(/^whsec_/, ''), 'base64');
  const sig = crypto.createHmac('sha256', key).update(`${id}.${ts}.${raw}`).digest('base64');
  return { 'svix-id': id, 'svix-timestamp': String(ts), 'svix-signature': `v1,${sig}` };
}

function setup(name: string, listing: string) {
  const prop = db.addProperty({ name, type: 'shortlet' });
  const room = db.addRoom(prop.id, `Apt ${listing}`, listing)!;
  db.saveRoom({ ...room, pmsRoomId: listing });
  const day = (offset: number) => time.localDateInZone(new Date(Date.now() + offset * 86_400_000), prop.timezone);
  return { prop, room, day };
}

const activeGuest = (roomId: string) => {
  const stay = db.getRoomById(roomId)?.stay;
  return stay && stay.status === 'active' ? stay.guestName : null;
};

function hostaway(r: Record<string, unknown>) {
  return { event: 'reservation.updated', object: 'reservation', data: r };
}

describe('Client channel-manager adapters (DEC-046)', () => {
  before(async () => {
    server = createApp().app.listen(0);
    await new Promise<void>((resolve) => server.once('listening', () => resolve()));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  after(() => {
    server.closeAllConnections?.();
    server.close();
    db.resetDbConnection?.();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('CH-HOSTAWAY-AUTH / FUTURE / TODAY / CANCEL / IGNORE / ENDED', async () => {
    const { prop, room, day } = setup('Hostaway Lofts', '40270');
    const secret = db.rotateIntegrationSecret(prop.id, 'test').secret;
    const send = (body: unknown, password = secret) =>
      api('POST', '/api/integrations/hostaway/webhook', { body, headers: { Authorization: basic(password) } });

    // AUTH
    assert.equal((await api('POST', '/api/integrations/hostaway/webhook', { body: {} })).status, 401);
    assert.equal((await send({}, 'whsec_wrong-secret-0123456789')).status, 401);

    // FUTURE: stored, not shown.
    const future = { id: 9001, listingMapId: 40270, status: 'new', guestFirstName: 'Chioma', guestName: 'Chioma Obi', arrivalDate: day(5), departureDate: day(8), checkOutTime: 11 };
    const f = await send(hostaway(future));
    assert.equal(f.status, 200, JSON.stringify(f.body));
    assert.equal(f.body.action, 'created');
    assert.equal(activeGuest(room.id), null, 'a future booking does not appear on the TV');
    const stored = db.findReservationByExternalId(prop.id, 'hostaway:9001')!;
    assert.equal(stored.status, 'created');
    assert.equal(stored.guestName, 'Chioma', 'only the first name is stored');
    assert.equal(stored.checkoutTime, '11:00');

    // CANCEL the future booking: reservation cancelled, guest erased.
    const c = await send(hostaway({ ...future, status: 'cancelled' }));
    assert.equal(c.body.action, 'cancelled');
    assert.equal(db.findReservationByExternalId(prop.id, 'hostaway:9001')!.status, 'cancelled');
    assert.notEqual(db.getGuestById(stored.guestId)?.firstName, 'Chioma', 'the cancelled guest is erased');

    // TODAY: checks in at once.
    const today = { id: 9002, listingMapId: 40270, status: 'new', guestFirstName: 'Tunde', arrivalDate: day(0), departureDate: day(2), checkOutTime: 23 };
    const t = await send(hostaway(today));
    assert.equal(t.body.action, 'checked_in', JSON.stringify(t.body));
    assert.equal(activeGuest(room.id), 'Tunde');
    // Duplicate delivery: same reservation, still in residence.
    const dup = await send(hostaway(today));
    assert.equal(dup.body.action, 'updated');
    assert.equal(dup.body.reservationId, t.body.reservationId);
    // Modified departure reaches the live stay.
    await send(hostaway({ ...today, status: 'modified', departureDate: day(3) }));
    assert.equal(db.getRoomById(room.id)?.stay?.checkOut, day(3));

    // IGNORE: message events, unknown shapes, unconfirmed statuses, unmapped listings.
    for (const body of [
      { event: 'message.received', object: 'conversationMessage', data: { id: 1, body: 'hi' } },
      { hello: 'world' },
      hostaway({ ...today, id: 9003, status: 'inquiry', arrivalDate: day(10), departureDate: day(12) }),
      hostaway({ ...today, id: 9004, listingMapId: 11111, arrivalDate: day(10), departureDate: day(12) }),
    ]) {
      const r = await send(body);
      assert.equal(r.status, 200);
      assert.equal(r.body.action, 'ignored', JSON.stringify(r.body));
    }
    assert.equal(db.findReservationByExternalId(prop.id, 'hostaway:9003'), null);
    assert.equal(db.findReservationByExternalId(prop.id, 'hostaway:9004'), null);

    // ENDED: check out, then a late "modified" event must not bring the guest back.
    db.checkoutAndPurgeRoom(room.id, 'test');
    assert.equal(activeGuest(room.id), null);
    const late = await send(hostaway({ ...today, status: 'modified' }));
    assert.equal(late.body.action, 'ignored');
    assert.equal(activeGuest(room.id), null);
  });

  it('CH-GUESTY-SIGNATURE / V2 / ORDER / CANCEL-INHOUSE', async () => {
    const { prop, room, day } = setup('Guesty Suites', 'sub-unit-7');
    const url = `/api/integrations/guesty/webhook/${prop.id}`;
    const payload = (over: Record<string, unknown> = {}, meta: Record<string, unknown> = {}) => ({
      data: {
        accountId: 'acc-1',
        reservationId: 'g-500',
        unitId: 'parent-listing',
        unitTypeId: 'sub-unit-7',
        status: 'confirmed',
        checkInDateLocalized: day(0),
        checkOutDateLocalized: day(2),
        stay: [{ checkInDateLocalized: day(0), checkOutDateLocalized: day(2), etd: `${day(2)}T23:30:00` }],
        ...over,
      },
      event: 'reservation.created.v2',
      meta: { eventId: crypto.randomUUID(), publishedAt: new Date().toISOString(), ...meta },
    });
    const send = (body: unknown, headersFor: (raw: string) => Record<string, string> = svixHeaders) => {
      const raw = JSON.stringify(body);
      return api('POST', url, { raw, headers: headersFor(raw) });
    };

    // SIGNATURE: no secret configured yet.
    assert.equal((await send(payload())).status, 401);
    db.setProviderSigningKey(prop.id, 'guesty', GUESTY_SECRET, 'test');
    // Wrong secret, stale timestamp, missing headers.
    const other = `whsec_${crypto.randomBytes(24).toString('base64')}`;
    assert.equal((await send(payload(), (raw) => svixHeaders(raw, other))).status, 401);
    assert.equal((await send(payload(), (raw) => svixHeaders(raw, GUESTY_SECRET, Math.floor(Date.now() / 1000) - 3600))).status, 401);
    assert.equal((await send(payload(), () => ({}))).status, 401);
    // Body changed after signing.
    const raw = JSON.stringify(payload());
    const tampered = await api('POST', url, { raw: raw.replace('confirmed', 'canceled'), headers: svixHeaders(raw) });
    assert.equal(tampered.status, 401);

    // V2: today, sub-unit matched, no guest name in v2.
    const v2 = await send(payload({}, { publishedAt: '2026-12-20T10:00:00.000Z' }));
    assert.equal(v2.status, 200, JSON.stringify(v2.body));
    assert.equal(v2.body.action, 'checked_in');
    assert.equal(activeGuest(room.id), 'Guest');
    assert.equal(db.getRoomById(room.id)?.stay?.checkoutTime, '23:30');

    // ORDER: an older event (earlier publishedAt) is skipped.
    const older = await send({ ...payload({ checkOutDateLocalized: day(9) }, { publishedAt: '2026-12-20T09:00:00.000Z' }), event: 'reservation.updated.v2' });
    assert.equal(older.body.action, 'ignored');
    assert.equal(db.getRoomById(room.id)?.stay?.checkOut, day(2));

    // Unhandled events are answered 200.
    assert.equal((await send({ event: 'listing.updated', data: {} })).body.action, 'ignored');

    // CANCEL-INHOUSE: the stay ends and the room is purged.
    const cancel = await send({ ...payload({ status: 'canceled' }, { publishedAt: '2026-12-20T11:00:00.000Z', subType: 'CANCELED' }), event: 'reservation.updated.v2' });
    assert.equal(cancel.body.action, 'checked_out', JSON.stringify(cancel.body));
    assert.equal(activeGuest(room.id), null);
  });

  it('CH-SCHEDULER: activates on the arrival day, closes bookings never activated', async () => {
    const { prop, room, day } = setup('Scheduler Flats', 'L-77');
    const a = channel.applyChannelBooking(prop.id, {
      provider: 'hostaway', bookingId: 's-1', unitIds: ['L-77'], state: 'booked', vendorStatus: 'new',
      firstName: 'Ngozi', checkIn: day(2), checkOut: day(4), checkoutTime: '11:00',
    });
    assert.equal(a.action, 'created');
    assert.deepEqual(channel.activateDueChannelBookings(new Date()), [], 'not due yet');
    const arrival = new Date(Date.now() + 2 * 86_400_000);
    assert.deepEqual(channel.activateDueChannelBookings(arrival), [room.id]);
    assert.equal(activeGuest(room.id), 'Ngozi');

    // A pending booking whose checkout deadline passed without check-in is closed.
    db.checkoutAndPurgeRoom(room.id, 'test');
    const b = channel.applyChannelBooking(prop.id, {
      provider: 'hostaway', bookingId: 's-2', unitIds: ['L-77'], state: 'booked', vendorStatus: 'new',
      firstName: 'Ifeanyi', checkIn: day(6), checkOut: day(7), checkoutTime: '11:00',
    });
    assert.equal(b.action, 'created');
    channel.activateDueChannelBookings(new Date(Date.now() + 9 * 86_400_000));
    assert.equal(db.findReservationByExternalId(prop.id, 'hostaway:s-2')!.status, 'cancelled');
  });

  it('CH-ADMIN-SECRET: scoped to managers of the property; secret never returned', async () => {
    const mine = db.addProperty({ name: 'Mine Hotel', type: 'hotel' });
    const theirs = db.addProperty({ name: 'Theirs Hotel', type: 'hotel' });
    db.createUser({ email: 'mgr@mine.test', name: 'Mgr', password: 'manager-pass-123456', role: 'manager', propertyId: mine.id });
    const login = await api('POST', '/api/auth/login', { body: { email: 'mgr@mine.test', password: 'manager-pass-123456' } });
    assert.equal(login.status, 200, JSON.stringify(login.body));
    const auth = { Authorization: `Bearer ${login.body.token}` };
    const path = (id: string) => `/api/admin/properties/${id}/guesty-signing-secret`;

    assert.equal((await api('PUT', path(mine.id), { body: { secret: GUESTY_SECRET } })).status, 401);
    assert.equal((await api('PUT', path(theirs.id), { body: { secret: GUESTY_SECRET }, headers: auth })).status, 404);
    assert.equal((await api('PUT', path(mine.id), { body: { secret: 'not-a-secret' }, headers: auth })).status, 400);
    const ok = await api('PUT', path(mine.id), { body: { secret: GUESTY_SECRET }, headers: auth });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.info.last4, GUESTY_SECRET.slice(-4));
    assert.ok(!JSON.stringify(ok.body).includes(GUESTY_SECRET), 'the secret is not echoed');
    assert.equal(ok.body.webhookPath, `/api/integrations/guesty/webhook/${mine.id}`);
    const del = await api('DELETE', path(mine.id), { headers: auth });
    assert.equal(del.body.removed, true);
    assert.equal(db.getProviderSigningSecret(mine.id, 'guesty'), null);
  });
});
