/**
 * P1 lifecycle-correctness regression tests (remediation plan items 9–14).
 * Boots the real Express app and exercises the HTTP API, plus the scheduler and the
 * migration path directly. Each test names the defect / plan item it guards.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import type { Server } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { after, before, describe, it } from 'node:test';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hotel-tv-p1-'));
process.env.DB_PATH = path.join(tmpDir, 'p1.db');
process.env.UPLOADS_DIR = path.join(tmpDir, 'uploads');
process.env.JWT_SECRET = 'p1-lifecycle-test-jwt-secret-0123456789abcdef';
process.env.DEFAULT_ADMIN_PASSWORD = 'p1-bootstrap-admin-pass';
delete process.env.PMS_WEBHOOK_SECRET;

const { createApp } = await import('../server/index.js');
const db = await import('../server/db.js');
const scheduler = await import('../server/scheduler.js');
const { formatWifiQrString, effectiveTvMode } = await import('../src/lib/api.js');
const { localDateInZone, instantToZonedInput } = await import('../server/time.js');

type Json = Record<string, any>;
type TvPayload = import('../server/types.js').TvPayload;
let server: Server;
let base = '';
let superToken = '';
let mgrToken = '';
let deskToken = '';
let otherMgrToken = '';
let prop: Json;
let otherProp: Json;

const PNG_1x1 = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000970485973000003e8000003e801b57b526b0000000d49444154089963f8cfc0f01f00050001ffabce36890000000049454e44ae426082',
  'hex'
);

async function api(method: string, url: string, opts: { token?: string; body?: unknown } = {}) {
  const headers: Record<string, string> = {};
  if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${base}${url}`, {
    method,
    headers,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const text = await res.text();
  let body: Json = {};
  try {
    body = text ? JSON.parse(text) : {};
  } catch {
    body = { raw: text };
  }
  return { status: res.status, body };
}

async function login(email: string, password: string) {
  const r = await api('POST', '/api/auth/login', { body: { email, password } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body.token as string;
}

const isoDay = (offset: number) => localDateInZone(new Date(Date.now() + offset * 86400000), 'Africa/Lagos');

let roomSeq = 0;
async function newRoom(p: Json = prop) {
  roomSeq += 1;
  const r = await api('POST', '/api/admin/rooms', {
    token: superToken,
    body: { propertyId: p.id, name: `P1 Room ${roomSeq}`, roomNumber: `P1-${roomSeq}` },
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body as Json;
}

async function newGuest(firstName: string, p: Json = prop, token = deskToken) {
  const g = await api('POST', '/api/admin/guests', { token, body: { propertyId: p.id, firstName } });
  assert.equal(g.status, 201, JSON.stringify(g.body));
  return g.body as Json;
}

async function newReservation(room: Json, guest: Json, inOff: number, outOff: number, token = deskToken) {
  const r = await api('POST', '/api/admin/reservations', {
    token,
    body: { roomId: room.id, guestId: guest.id, checkInDate: isoDay(inOff), checkOutDate: isoDay(outOff) },
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body as Json;
}

async function checkedInStay(name: string, nights = 2) {
  const room = await newRoom();
  const guest = await newGuest(name);
  const res = await newReservation(room, guest, 0, nights);
  const ci = await api('POST', `/api/admin/reservations/${res.id}/checkin`, { token: deskToken });
  assert.equal(ci.status, 200, JSON.stringify(ci.body));
  return { room, guest, res };
}

describe('P1 lifecycle correctness', () => {
  before(async () => {
    const { app } = createApp();
    server = app.listen(0);
    await new Promise((r) => server.once('listening', r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    superToken = await login('admin@smarthoteltv.com', 'p1-bootstrap-admin-pass');
    prop = (await api('POST', '/api/admin/properties', {
      token: superToken,
      body: { name: 'P1 Apartments', type: 'shortlet', wifiSsid: 'P1Net', wifiPassword: 'p1-wifi-pass' },
    })).body;
    otherProp = (await api('POST', '/api/admin/properties', {
      token: superToken,
      body: { name: 'P1 Other Hotel', type: 'hotel' },
    })).body;
    for (const [email, role, p] of [
      ['mgr@p1.test', 'manager', prop],
      ['desk@p1.test', 'receptionist', prop],
      ['other@p1.test', 'manager', otherProp],
    ] as const) {
      const r = await api('POST', '/api/admin/users', {
        token: superToken,
        body: { email, name: email, password: 'p1-password-123', role, propertyId: p.id },
      });
      assert.equal(r.status, 201, JSON.stringify(r.body));
    }
    mgrToken = await login('mgr@p1.test', 'p1-password-123');
    deskToken = await login('desk@p1.test', 'p1-password-123');
    otherMgrToken = await login('other@p1.test', 'p1-password-123');
  });

  after(async () => {
    server.closeAllConnections?.();
    await new Promise((r) => server.close(r));
    db.resetDbConnection();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  // ---------- Item 9: reservation state machine ----------

  it('P1-9a: created → cancelled allowed; cancelled cannot be checked in or cancelled again', async () => {
    const room = await newRoom();
    const res = await newReservation(room, await newGuest('Cancelme'), 5, 7);
    const c = await api('POST', `/api/admin/reservations/${res.id}/cancel`, { token: deskToken });
    assert.equal(c.status, 200);
    assert.equal(c.body.reservation.status, 'cancelled');
    assert.equal((await api('POST', `/api/admin/reservations/${res.id}/checkin`, { token: deskToken })).status, 409);
    assert.equal((await api('POST', `/api/admin/reservations/${res.id}/cancel`, { token: deskToken })).status, 409);
    // a cancelled reservation frees the nights
    await newReservation(room, await newGuest('Takesslot'), 5, 7);
  });

  it('P1-9b: reservation checkout purges the room; a checked-in reservation cannot be cancelled; double checkout is 409', async () => {
    const { room, res } = await checkedInStay('Checkoutme');
    assert.equal((await api('POST', `/api/admin/reservations/${res.id}/cancel`, { token: deskToken })).status, 409);
    const co = await api('POST', `/api/admin/reservations/${res.id}/checkout`, { token: deskToken });
    assert.equal(co.status, 200, JSON.stringify(co.body));
    assert.equal(co.body.reservation.status, 'checked_out');
    assert.equal(co.body.reservation.guestToken, undefined);
    assert.equal(db.getRoomById(room.id)!.stay, null);
    assert.equal((await api('POST', `/api/admin/reservations/${res.id}/checkout`, { token: deskToken })).status, 409);
  });

  it('P1-9c: extending a checked-in reservation updates the live stay and re-checks conflicts (AUD-009)', async () => {
    const { room, res } = await checkedInStay('Extender');
    const later = await newReservation(room, await newGuest('Later'), 4, 6);
    const ok = await api('PUT', `/api/admin/reservations/${res.id}`, {
      token: deskToken,
      body: { checkOutDate: isoDay(3), checkoutTime: '1:00 PM' },
    });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.equal(db.getRoomById(room.id)!.stay!.checkOut, isoDay(3));
    assert.equal(db.getRoomById(room.id)!.stay!.checkoutTime, '1:00 PM');
    const clash = await api('PUT', `/api/admin/reservations/${res.id}`, { token: deskToken, body: { checkOutDate: isoDay(5) } });
    assert.equal(clash.status, 409, 'extension into the next booking must be refused');
    assert.equal(db.getRoomById(room.id)!.stay!.checkOut, isoDay(3), 'stay unchanged after refused extension');
    const moveIn = await api('PUT', `/api/admin/reservations/${res.id}`, { token: deskToken, body: { checkInDate: isoDay(-1) } });
    assert.equal(moveIn.status, 409, 'check-in date of a resident guest is immutable');
    assert.equal((await api('PUT', `/api/admin/reservations/${later.id}`, { token: deskToken, body: { checkOutDate: 'tomorrow' } })).status, 400);
    assert.equal((await api('PUT', `/api/admin/reservations/${later.id}`, { token: deskToken, body: { checkoutTime: '25:99' } })).status, 400);
  });

  it('P1-9d: a manual stay (room editor) is backed by a reservation, so the conflict engine sees it', async () => {
    const room = await newRoom();
    const put = await api('PUT', `/api/admin/rooms/${room.id}/stay`, {
      token: deskToken,
      body: { guestName: 'Walkin', checkIn: isoDay(0), checkOut: isoDay(3), checkoutTime: '11:00 AM', status: 'active', modeOverride: 'auto' },
    });
    assert.equal(put.status, 200, JSON.stringify(put.body));
    const stay = db.getRoomById(room.id)!.stay!;
    assert.ok(stay.reservationId, 'stay has a backing reservation');
    const backing = db.listReservations(prop.id).find((r) => r.id === stay.reservationId)!;
    assert.equal(backing.status, 'checked_in');
    const g = await newGuest('Overlap');
    const r = await api('POST', '/api/admin/reservations', {
      token: deskToken,
      body: { roomId: room.id, guestId: g.id, checkInDate: isoDay(1), checkOutDate: isoDay(2) },
    });
    assert.equal(r.status, 409);
    // Room-editor extension updates that same reservation
    const ext = await api('PUT', `/api/admin/rooms/${room.id}/stay`, {
      token: deskToken,
      body: { ...stay, checkOut: isoDay(4) },
    });
    assert.equal(ext.status, 200);
    assert.equal(db.getRoomById(room.id)!.stay!.reservationId, stay.reservationId);
    assert.equal(db.listReservations(prop.id).find((x) => x.id === stay.reservationId)!.checkOutDate, isoDay(4));
  });

  it('P1-9e: an iCal booking that collides with an open reservation is not applied and the reason is recorded', async () => {
    const room = await newRoom();
    await newReservation(room, await newGuest('Direct'), 0, 3);
    const d = (n: number) => isoDay(n).replace(/-/g, '');
    const ics = ['BEGIN:VCALENDAR', 'BEGIN:VEVENT', `DTSTART;VALUE=DATE:${d(0)}`, `DTEND;VALUE=DATE:${d(2)}`, 'SUMMARY:Airbnb (Clash)', 'UID:clash-1', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
    const r = await api('POST', `/api/admin/rooms/${room.id}/sync-ical`, { token: deskToken, body: { sampleIcs: ics } });
    assert.equal(r.status, 409, JSON.stringify(r.body));
    const after = db.getRoomById(room.id)!;
    assert.equal(after.stay, null);
    assert.match(after.lastIcalSyncStatus || '', /^Not applied:/);
  });

  // ---------- Item 10: validation & unique room numbers ----------

  it('P1-10a: stay and reservation input is validated (dates, checkout time, modes)', async () => {
    const room = await newRoom();
    const bad = async (body: Json) =>
      (await api('PUT', `/api/admin/rooms/${room.id}/stay`, { token: deskToken, body })).status;
    const okStay = { guestName: 'V', checkIn: isoDay(0), checkOut: isoDay(1), checkoutTime: '11:00 AM', status: 'active', modeOverride: 'auto' };
    assert.equal(await bad({ ...okStay, checkIn: '2026-02-30' }), 400);
    assert.equal(await bad({ ...okStay, checkOut: isoDay(0) }), 400);
    assert.equal(await bad({ ...okStay, checkoutTime: 'noonish' }), 400);
    assert.equal(await bad({ ...okStay, modeOverride: 'party' }), 400);
    assert.equal(await bad({ ...okStay, guestName: '  ' }), 400);
    assert.equal(
      await bad({ ...okStay, occasion: { enabled: true, type: 'birthday', headline: 'x', message: '', activeFrom: 'soon' } }),
      400
    );
    const g = await newGuest('BadTime');
    const r = await api('POST', '/api/admin/reservations', {
      token: deskToken,
      body: { roomId: room.id, guestId: g.id, checkInDate: isoDay(0), checkOutDate: isoDay(1), checkoutTime: '99:00' },
    });
    assert.equal(r.status, 400);
  });

  it('P1-10b: room numbers are unique per property (case/space-insensitive); same number allowed in another property; rename checks it', async () => {
    const a = await api('POST', '/api/admin/rooms', { token: mgrToken, body: { propertyId: prop.id, name: 'Suite A', roomNumber: 'PH-1' } });
    assert.equal(a.status, 201);
    assert.equal((await api('POST', '/api/admin/rooms', { token: mgrToken, body: { propertyId: prop.id, name: 'Dup', roomNumber: ' ph-1 ' } })).status, 409);
    assert.equal((await api('POST', '/api/admin/rooms', { token: superToken, body: { propertyId: otherProp.id, name: 'Other', roomNumber: 'PH-1' } })).status, 201);
    const b = await api('POST', '/api/admin/rooms', { token: mgrToken, body: { propertyId: prop.id, name: 'Suite B', roomNumber: 'PH-2' } });
    assert.equal((await api('PATCH', `/api/admin/rooms/${b.body.id}`, { token: mgrToken, body: { roomNumber: 'PH-1' } })).status, 409);
    const ren = await api('PATCH', `/api/admin/rooms/${b.body.id}`, { token: mgrToken, body: { name: 'Garden Suite', roomNumber: 'PH-3' } });
    assert.equal(ren.status, 200);
    assert.equal(db.getRoomById(b.body.id)!.name, 'Garden Suite');
    assert.equal((await api('PATCH', `/api/admin/rooms/${b.body.id}`, { token: deskToken, body: { name: 'x' } })).status, 403);
    assert.equal((await api('PATCH', `/api/admin/rooms/${b.body.id}`, { token: otherMgrToken, body: { name: 'x' } })).status, 404);
    // The database itself refuses a duplicate (unique index), not only the API.
    assert.throws(() =>
      db.getDb().prepare('UPDATE rooms SET room_number = ? WHERE id = ?').run('ph-1', b.body.id)
    );
  });

  it('P1-10c: migration 003 de-duplicates legacy room numbers before adding the unique index', () => {
    const legacyPath = path.join(tmpDir, 'legacy.db');
    const raw = new DatabaseSync(legacyPath);
    raw.exec('CREATE TABLE schema_migrations (version TEXT PRIMARY KEY, applied_at TEXT NOT NULL);');
    for (const f of ['001_initial_schema.sql', '002_integration_secrets.sql']) {
      raw.exec(fs.readFileSync(path.join(process.cwd(), 'db', 'migrations', f), 'utf-8'));
      raw.prepare('INSERT INTO schema_migrations VALUES (?, ?)').run(f, new Date().toISOString());
    }
    raw.prepare('INSERT INTO properties (id, slug, data_json, updated_at) VALUES (?, ?, ?, ?)').run('prop-legacy', 'prop-legacy', '{}', 'x');
    for (const id of ['room-aaaa', 'room-bbbb']) {
      raw.prepare('INSERT INTO rooms (id, property_id, room_number, status, data_json, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
        .run(id, 'prop-legacy', '101', 'available', JSON.stringify({ id, roomNumber: '101' }), 'x');
    }
    raw.close();
    const prevPath = process.env.DB_PATH;
    try {
      process.env.DB_PATH = legacyPath;
      const migrated = db.getDb();
      const rows = migrated.prepare('SELECT id, room_number FROM rooms ORDER BY rowid').all() as Json[];
      assert.equal(rows[0].room_number, '101');
      assert.equal(rows[1].room_number, '101-dup-bbbb');
      // Since migration 004 the room record is read from columns (REQ-032).
      assert.equal(db.getRoomById('room-bbbb')!.roomNumber, '101-dup-bbbb');
      const applied = migrated.prepare(`SELECT version FROM schema_migrations WHERE version = '003_p1_lifecycle.sql'`).get();
      assert.ok(applied, 'migration 003 recorded');
    } finally {
      process.env.DB_PATH = prevPath;
      db.getDb(); // reconnect to the test database
    }
  });

  // ---------- Item 11: time-boundary push & timeline ----------

  it('P1-11a: the TV payload carries a mode timeline (occasion start/end, checkout day) evaluated by the priority engine', async () => {
    const { room } = await checkedInStay('Timeline', 2);
    const start = new Date(Date.now() + 2 * 3600 * 1000);
    const end = new Date(Date.now() + 5 * 3600 * 1000);
    const occ = await api('POST', '/api/admin/occasions', {
      token: deskToken,
      body: { roomId: room.id, type: 'birthday', headline: 'Happy Birthday, Timeline', activeFrom: start.toISOString(), activeUntil: end.toISOString() },
    });
    assert.equal(occ.status, 201, JSON.stringify(occ.body));
    const tv = await api('GET', `/api/tv/${room.id}`, { token: deskToken });
    assert.equal(tv.body.resolvedMode, 'welcome');
    const payload = tv.body as TvPayload;
    const tl = tv.body.modeTimeline as Array<{ at: string; mode: string }>;
    assert.ok(tl.some((t) => t.mode === 'occasion' && t.at === start.toISOString()), JSON.stringify(tl));
    assert.ok(tl.some((t) => t.mode === 'welcome' && new Date(t.at).getTime() === end.getTime() + 1), JSON.stringify(tl));
    // Client mirror: the TV switches at the boundary without a server push
    assert.equal(effectiveTvMode(payload, new Date(start.getTime() - 1000)), 'welcome');
    assert.equal(effectiveTvMode(payload, new Date(start.getTime() + 1000)), 'occasion');
    assert.equal(effectiveTvMode(payload, new Date(end.getTime() + 1000)), 'welcome');
  });

  it('P1-11b: the scheduler pushes an occasion start to connected TVs at the boundary (real clock, AUD-027)', async () => {
    const { room } = await checkedInStay('Pushme', 2);
    const pushed: Array<{ roomId: string; at: number }> = [];
    scheduler.noteRoomModePushed(room.id, 'welcome');
    const handle = scheduler.startBackgroundScheduler(async (roomId) => {
      pushed.push({ roomId, at: Date.now() });
    });
    try {
      await new Promise((r) => setTimeout(r, 300)); // let the boot pass finish
      const startsAt = Date.now() + 1500;
      db.setRoomOccasion(room.id, {
        enabled: true,
        type: 'birthday',
        headline: 'Happy Birthday, Pushme',
        message: '',
        activeFrom: new Date(startsAt).toISOString(),
      });
      scheduler.notifyScheduleChanged();
      await new Promise((r) => setTimeout(r, 3000));
      const hit = pushed.find((p) => p.roomId === room.id);
      assert.ok(hit, `no push for ${room.id}; pushes: ${JSON.stringify(pushed)}`);
      assert.ok(hit.at >= startsAt && hit.at - startsAt < 1500, `pushed ${hit.at - startsAt} ms after the boundary`);
      assert.equal(db.resolveRoomMode(db.getRoomById(room.id)!, db.getPropertyById(prop.id)!), 'occasion');
    } finally {
      handle.stop();
    }
  });

  it('P1-11c: zoneless override expiry is wall time in the property timezone (Africa/Lagos = UTC+1)', async () => {
    const room = await newRoom();
    const local = instantToZonedInput(new Date(Date.now() + 3 * 3600 * 1000).toISOString(), 'Africa/Lagos');
    const r = await api('POST', '/api/admin/overrides', { token: mgrToken, body: { roomId: room.id, mode: 'maintenance', expiresAt: local } });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const [d, t] = local.split('T');
    const [h, m] = t.split(':').map(Number);
    const expected = new Date(Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10), h - 1, m)).toISOString();
    assert.equal(r.body.expiresAt, expected);
    const tv = await api('GET', `/api/tv/${room.id}`, { token: mgrToken });
    assert.deepEqual(tv.body.modeTimeline, [{ at: expected, mode: 'vacant' }]);
    assert.equal((await api('POST', '/api/admin/overrides', { token: mgrToken, body: { roomId: room.id, mode: 'vacant', expiresAt: '2020-01-01T00:00' } })).status, 400);
  });

  // ---------- Item 12: inactivity setting ----------

  it('P1-12: guest-guide inactivity timeout is a validated property setting delivered to the TV', async () => {
    assert.equal((await api('PUT', `/api/admin/properties/${prop.id}`, { token: mgrToken, body: { guideInactivitySeconds: 5 } })).status, 400);
    assert.equal((await api('PUT', `/api/admin/properties/${prop.id}`, { token: mgrToken, body: { timezone: 'Mars/Olympus' } })).status, 400);
    assert.equal((await api('PUT', `/api/admin/properties/${prop.id}`, { token: mgrToken, body: { defaultCheckoutTime: 'late' } })).status, 400);
    const ok = await api('PUT', `/api/admin/properties/${prop.id}`, { token: mgrToken, body: { guideInactivitySeconds: 30 } });
    assert.equal(ok.status, 200);
    const room = await newRoom();
    const tv = await api('GET', `/api/tv/${room.id}`, { token: mgrToken });
    assert.equal(tv.body.property.guideInactivitySeconds, 30);
  });

  // ---------- Item 13: Wi-Fi security ----------

  it('P1-13a: QR encoder supports WPA/WPA3/WEP/open and hidden networks (AUD-020)', () => {
    assert.equal(formatWifiQrString('Net', 'pw', 'WPA'), 'WIFI:T:WPA;S:Net;P:pw;;');
    assert.equal(formatWifiQrString('Net', 'pw', 'WPA3'), 'WIFI:T:SAE;S:Net;P:pw;;');
    assert.equal(formatWifiQrString('Net', 'abcde', 'WEP'), 'WIFI:T:WEP;S:Net;P:abcde;;');
    assert.equal(formatWifiQrString('Lobby', 'ignored', 'nopass'), 'WIFI:T:nopass;S:Lobby;;');
    assert.equal(formatWifiQrString('Secret', 'pw', 'WPA', true), 'WIFI:T:WPA;S:Secret;P:pw;H:true;;');
    assert.equal(formatWifiQrString('Net', 'pw', undefined), 'WIFI:T:WPA;S:Net;P:pw;;');
  });

  it('P1-13b: Wi-Fi security / hidden are configured per property (validated) and room overrides apply', async () => {
    assert.equal((await api('PUT', `/api/admin/properties/${prop.id}`, { token: mgrToken, body: { wifiSecurity: 'WPA9' } })).status, 400);
    assert.equal((await api('PUT', `/api/admin/properties/${prop.id}`, { token: mgrToken, body: { wifiSecurity: 'WEP', wifiHidden: true } })).status, 200);
    const room = await newRoom();
    let tv = await api('GET', `/api/tv/${room.id}`, { token: mgrToken });
    assert.deepEqual(tv.body.effectiveWifi, { ssid: 'P1Net', password: 'p1-wifi-pass', security: 'WEP', hidden: true });
    const ov = await api('PUT', `/api/admin/rooms/${room.id}/integrations`, {
      token: mgrToken,
      body: { wifiSsidOverride: 'GuestOpen', wifiSecurityOverride: 'nopass', wifiHiddenOverride: false },
    });
    assert.equal(ov.status, 200);
    tv = await api('GET', `/api/tv/${room.id}`, { token: mgrToken });
    assert.deepEqual(tv.body.effectiveWifi, { ssid: 'GuestOpen', password: '', security: 'nopass', hidden: false });
    const mirror = db.getDb().prepare('SELECT security_type, hidden FROM wifi_configurations WHERE property_id = ?').get(prop.id) as Json;
    assert.deepEqual({ ...mirror }, { security_type: 'WEP', hidden: 1 });
    await api('PUT', `/api/admin/properties/${prop.id}`, { token: mgrToken, body: { wifiSecurity: 'WPA', wifiHidden: false } });
  });

  // ---------- Item 14: guests, photos, rooms, occasions, schedules ----------

  it('P1-14a: guest edit updates the live TV name; validation; tenant scope', async () => {
    const { room, guest } = await checkedInStay('Oldname');
    const r = await api('PUT', `/api/admin/guests/${guest.id}`, { token: deskToken, body: { firstName: 'Newname', email: 'new@guest.test' } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(db.getRoomById(room.id)!.stay!.guestName, 'Newname');
    assert.equal((await api('PUT', `/api/admin/guests/${guest.id}`, { token: deskToken, body: { email: 'not-an-email' } })).status, 400);
    assert.equal((await api('PUT', `/api/admin/guests/${guest.id}`, { token: deskToken, body: { firstName: '' } })).status, 400);
    assert.equal((await api('PUT', `/api/admin/guests/${guest.id}`, { token: otherMgrToken, body: { firstName: 'X' } })).status, 403);
  });

  it('P1-14b: guest delete — refused with open reservation, hard delete without history, anonymise with history; managers only', async () => {
    const { res, guest } = await checkedInStay('Erasable');
    assert.equal((await api('DELETE', `/api/admin/guests/${guest.id}`, { token: mgrToken })).status, 409);
    await api('POST', `/api/admin/reservations/${res.id}/checkout`, { token: deskToken });
    assert.equal((await api('DELETE', `/api/admin/guests/${guest.id}`, { token: deskToken })).status, 403);
    const del = await api('DELETE', `/api/admin/guests/${guest.id}`, { token: mgrToken });
    assert.equal(del.status, 200);
    assert.deepEqual([del.body.deleted, del.body.anonymized], [false, true]);
    const erased = db.getGuestById(guest.id)!;
    assert.equal(erased.firstName, 'Erased guest');
    assert.equal(erased.email, undefined);
    const lone = await newGuest('NoHistory');
    const del2 = await api('DELETE', `/api/admin/guests/${lone.id}`, { token: mgrToken });
    assert.equal(del2.body.deleted, true);
    assert.equal(db.getGuestById(lone.id), null);
  });

  it('P1-14c: guest photo — sniffed upload, shown as the occasion portrait, readable only in scope, purged at checkout (AUD-031)', async () => {
    const { room, guest, res } = await checkedInStay('Portrait');
    const upload = async (bytes: Buffer, type: string) => {
      const fd = new FormData();
      fd.append('file', new Blob([new Uint8Array(bytes)], { type }), 'p.png');
      return fetch(`${base}/api/admin/guests/${guest.id}/photo`, { method: 'POST', headers: { Authorization: `Bearer ${deskToken}` }, body: fd });
    };
    assert.equal((await upload(Buffer.from('<html>not an image</html>'), 'image/png')).status, 400);
    const up = await upload(PNG_1x1, 'image/png');
    assert.equal(up.status, 201);
    const { url } = (await up.json()) as Json;
    const assetId = url.split('/').pop();
    await api('POST', '/api/admin/occasions', { token: deskToken, body: { roomId: room.id, type: 'birthday', headline: 'Happy Birthday, Portrait' } });
    const tv = await api('GET', `/api/tv/${room.id}`, { token: deskToken });
    assert.equal(tv.body.resolvedMode, 'occasion');
    // The TV receives the portrait as a short-lived signed URL (AUD-033), not a bare path.
    const signed = String(tv.body.room.stay.occasion.imageUrl);
    assert.ok(signed.startsWith(`${url}?exp=`) && signed.includes('&sig='), signed);
    assert.equal((await fetch(`${base}${url}`)).status, 401, 'anonymous read refused');
    assert.equal((await fetch(`${base}${url}`, { headers: { Authorization: `Bearer ${otherMgrToken}` } })).status, 401, 'other tenant refused');
    assert.equal((await fetch(`${base}${url}`, { headers: { Authorization: `Bearer ${deskToken}` } })).status, 200);
    const asset = db.getMediaAssetById(assetId)!;
    const file = path.join(process.env.UPLOADS_DIR!, asset.filename);
    assert.ok(fs.existsSync(file));
    await api('POST', `/api/admin/reservations/${res.id}/checkout`, { token: deskToken });
    assert.equal(db.getGuestById(guest.id)!.photoAssetId, undefined, 'photo unlinked at checkout');
    assert.equal(db.getMediaAssetById(assetId), null, 'asset soft-deleted');
    assert.ok(!fs.existsSync(file), 'file removed from disk');
  });

  it('P1-14d: occasions are persisted in special_occasions, need a resident guest, use property time and are scrubbed at checkout (AUD-016/036)', async () => {
    const empty = await newRoom();
    assert.equal((await api('POST', '/api/admin/occasions', { token: deskToken, body: { roomId: empty.id, headline: 'x' } })).status, 409);
    const { room, res } = await checkedInStay('Anniv');
    const r = await api('POST', '/api/admin/occasions', {
      token: deskToken,
      body: { roomId: room.id, type: 'anniversary', headline: 'Happy Anniversary, Anniv', activeFrom: `${isoDay(1)}T18:00`, activeUntil: `${isoDay(1)}T23:00` },
    });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const id = r.body.occasion.id as string;
    const row = db.getDb().prepare('SELECT * FROM special_occasions WHERE id = ?').get(id) as Json;
    assert.equal(row.is_active, 1);
    assert.equal(row.reservation_id, res.id);
    assert.equal(row.start_at, `${isoDay(1)}T17:00:00.000Z`, '18:00 Africa/Lagos = 17:00Z');
    const list = await api('GET', '/api/admin/occasions', { token: deskToken });
    assert.ok(list.body.occasions.some((o: Json) => o.id === id));
    assert.ok(!(await api('GET', '/api/admin/occasions', { token: otherMgrToken })).body.occasions.some((o: Json) => o.id === id));
    await api('POST', `/api/admin/reservations/${res.id}/checkout`, { token: deskToken });
    const scrubbed = db.getDb().prepare('SELECT * FROM special_occasions WHERE id = ?').get(id) as Json;
    assert.deepEqual([scrubbed.is_active, scrubbed.headline, scrubbed.message], [0, '', '']);
  });

  it('P1-14e: display schedules — CRUD, scope, validation, resolver priority and guest-mode guard (REQ-028)', async () => {
    const vacantRoom = await newRoom();
    const { room: occupied } = await checkedInStay('Scheduled');
    const now = Date.now();
    const iso = (ms: number) => new Date(ms).toISOString();
    assert.equal((await api('POST', '/api/admin/schedules', { token: deskToken, body: { propertyId: prop.id, targetMode: 'maintenance', startAt: iso(now), endAt: iso(now + 3600e3) } })).status, 403);
    assert.equal((await api('POST', '/api/admin/schedules', { token: otherMgrToken, body: { propertyId: prop.id, targetMode: 'maintenance', startAt: iso(now), endAt: iso(now + 3600e3) } })).status, 404);
    assert.equal((await api('POST', '/api/admin/schedules', { token: mgrToken, body: { propertyId: prop.id, targetMode: 'party', startAt: iso(now), endAt: iso(now + 3600e3) } })).status, 400);
    assert.equal((await api('POST', '/api/admin/schedules', { token: mgrToken, body: { propertyId: prop.id, targetMode: 'vacant', startAt: iso(now), endAt: iso(now - 1) } })).status, 400);

    // Property-wide checkout screen: applies to the occupied room only (guest mode needs a guest)
    const s1 = await api('POST', '/api/admin/schedules', {
      token: mgrToken,
      body: { propertyId: prop.id, label: 'Early checkout drill', targetMode: 'checkout', startAt: iso(now - 1000), endAt: iso(now + 3600e3) },
    });
    assert.equal(s1.status, 201, JSON.stringify(s1.body));
    const mode = async (roomId: string) => (await api('GET', `/api/tv/${roomId}`, { token: mgrToken })).body.resolvedMode;
    assert.equal(await mode(occupied.id), 'checkout');
    assert.equal(await mode(vacantRoom.id), 'vacant');

    // Higher-priority room maintenance window wins for that room
    const s2 = await api('POST', '/api/admin/schedules', {
      token: mgrToken,
      body: { propertyId: prop.id, roomId: occupied.id, targetMode: 'maintenance', startAt: iso(now - 1000), endAt: iso(now + 1800e3), priority: 50 },
    });
    assert.equal(s2.status, 201);
    assert.equal(await mode(occupied.id), 'maintenance');
    const persisted = db.getDb().prepare('SELECT COUNT(*) AS c FROM display_schedules WHERE property_id = ?').get(prop.id) as Json;
    assert.equal(persisted.c, 2);
    const listed = await api('GET', '/api/admin/schedules', { token: deskToken });
    assert.equal(listed.body.schedules.filter((s: Json) => s.propertyId === prop.id).length, 2);
    assert.equal((await api('GET', '/api/admin/schedules', { token: otherMgrToken })).body.schedules.length, 0);
    assert.equal((await api('DELETE', `/api/admin/schedules/${s2.body.id}`, { token: otherMgrToken })).status, 404);
    assert.equal((await api('DELETE', `/api/admin/schedules/${s2.body.id}`, { token: mgrToken })).status, 200);
    assert.equal((await api('DELETE', `/api/admin/schedules/${s1.body.id}`, { token: mgrToken })).status, 200);
    assert.equal(await mode(occupied.id), 'welcome');
  });

  it('P1-14f: room delete — refused with a resident guest or open reservation; otherwise removes room, devices and media', async () => {
    const { room, res } = await checkedInStay('Resident');
    assert.equal((await api('DELETE', `/api/admin/rooms/${room.id}`, { token: mgrToken })).status, 409);
    await api('POST', `/api/admin/reservations/${res.id}/checkout`, { token: deskToken });
    const upcoming = await newReservation(room, await newGuest('Future'), 10, 12);
    assert.equal((await api('DELETE', `/api/admin/rooms/${room.id}`, { token: mgrToken })).status, 409);
    await api('POST', `/api/admin/reservations/${upcoming.id}/cancel`, { token: deskToken });
    assert.equal((await api('DELETE', `/api/admin/rooms/${room.id}`, { token: deskToken })).status, 403);
    assert.equal((await api('DELETE', `/api/admin/rooms/${room.id}`, { token: otherMgrToken })).status, 404);
    assert.equal((await api('DELETE', `/api/admin/rooms/${room.id}`, { token: mgrToken })).status, 200);
    assert.equal(db.getRoomById(room.id), null);
    assert.equal((await api('GET', `/api/tv/${room.id}`, { token: mgrToken })).status, 401);
  });
});
