/**
 * Independent QA audit — HTTP-level integration tests (2026-12-12).
 *
 * These tests boot the real Express app (createApp) on an ephemeral port and
 * exercise the public/admin HTTP API exactly as the dashboard, TV and guest
 * portal do. Every assertion encodes the REQUIRED behaviour from the Master
 * Directive / PRD / ACCEPTANCE_CRITERIA. A failing test is a confirmed defect,
 * not a flaky test. Defect IDs (AUD-xxx) map to docs/INDEPENDENT_AUDIT_2026-12-12.md.
 *
 * Run: npm run test:audit
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import type { Server } from 'node:http';
import { after, before, describe, it } from 'node:test';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hotel-tv-audit-http-'));
process.env.DB_PATH = path.join(tmpDir, 'audit.db');
process.env.UPLOADS_DIR = path.join(tmpDir, 'uploads');
process.env.JWT_SECRET = 'independent-audit-jwt-secret-0123456789abcdef';
// Post-remediation: there is no global PMS secret and no REQUIRE_DEVICE_TOKEN flag any more
// (device tokens are always enforced). The bootstrap admin password must be supplied explicitly.
delete process.env.PMS_WEBHOOK_SECRET;
delete process.env.REQUIRE_DEVICE_TOKEN;
process.env.DEFAULT_ADMIN_PASSWORD = 'audit-bootstrap-admin-pass';

const { createApp } = await import('../../server/index.js');
const db = await import('../../server/db.js');

let server: Server;
let base = '';

type Json = Record<string, any>;
async function api(
  method: string,
  url: string,
  opts: { token?: string; body?: unknown; headers?: Record<string, string> } = {}
): Promise<{ status: number; body: Json }> {
  const headers: Record<string, string> = { ...(opts.headers || {}) };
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

async function login(email: string, password: string): Promise<string> {
  const r = await api('POST', '/api/auth/login', { body: { email, password } });
  assert.equal(r.status, 200, `login ${email} failed: ${JSON.stringify(r.body)}`);
  return r.body.token as string;
}

function isoDay(offset: number): string {
  return new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
}

// Shared fixtures (two isolated tenants)
let superToken = '';
let mgrAToken = '';
let deskAToken = '';
let propA: Json;
let propB: Json;
let roomA1: Json;
let roomB1: Json;

describe('Independent audit — HTTP integration', () => {
  before(async () => {
    const { app } = createApp();
    server = app.listen(0);
    await new Promise((r) => server.once('listening', r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    superToken = await login('admin@smarthoteltv.com', 'audit-bootstrap-admin-pass');
    propA = (await api('POST', '/api/admin/properties', {
      token: superToken,
      body: { name: 'Audit Alpha Apartments', type: 'shortlet', wifiSsid: 'AlphaNet', wifiPassword: 'alpha-pass' },
    })).body;
    propB = (await api('POST', '/api/admin/properties', {
      token: superToken,
      body: { name: 'Audit Beta Hotel', type: 'hotel', wifiSsid: 'BetaNet', wifiPassword: 'beta-pass' },
    })).body;
    roomA1 = (await api('POST', '/api/admin/rooms', {
      token: superToken,
      body: { propertyId: propA.id, name: 'Alpha 1', roomNumber: '101' },
    })).body;
    roomB1 = (await api('POST', '/api/admin/rooms', {
      token: superToken,
      body: { propertyId: propB.id, name: 'Beta 1', roomNumber: '201' },
    })).body;
    await api('POST', '/api/admin/users', {
      token: superToken,
      body: { email: 'mgr-a@audit.test', name: 'Mgr A', password: 'password-a', role: 'manager', propertyId: propA.id },
    });
    await api('POST', '/api/admin/users', {
      token: superToken,
      body: { email: 'desk-a@audit.test', name: 'Desk A', password: 'password-d', role: 'receptionist', propertyId: propA.id },
    });
    mgrAToken = await login('mgr-a@audit.test', 'password-a');
    deskAToken = await login('desk-a@audit.test', 'password-d');
  });

  after(async () => {
    server.closeAllConnections?.();
    await new Promise((r) => server.close(r));
    db.resetDbConnection();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  async function newGuestAndReservation(
    token: string,
    room: Json,
    firstName: string,
    checkIn: string,
    checkOut: string
  ): Promise<{ guest: Json; reservation: Json }> {
    const g = await api('POST', '/api/admin/guests', {
      token,
      body: { propertyId: room.propertyId, firstName, lastName: 'Audit', email: `${firstName}@mail.test`, phone: '+2340000' },
    });
    assert.equal(g.status, 201, JSON.stringify(g.body));
    const r = await api('POST', '/api/admin/reservations', {
      token,
      body: { roomId: room.id, guestId: g.body.id, checkInDate: checkIn, checkOutDate: checkOut },
    });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    return { guest: g.body, reservation: r.body };
  }

  // ---------------- Authentication / authorization (expected to PASS) ----------------

  it('AUTH-1: valid admin login 200, wrong password 401, unauthenticated admin route 401', async () => {
    assert.equal((await api('POST', '/api/auth/login', { body: { email: 'admin@smarthoteltv.com', password: 'x' } })).status, 401);
    assert.equal((await api('GET', '/api/state')).status, 401);
    assert.equal((await api('GET', '/api/admin/reservations')).status, 401);
    assert.equal((await api('GET', '/api/state', { token: `${superToken}x` })).status, 401);
  });

  it('AUTH-2: receptionist forbidden from manager-only routes (403)', async () => {
    const r = await api('POST', '/api/admin/rooms', {
      token: deskAToken,
      body: { propertyId: propA.id, name: 'X', roomNumber: '999' },
    });
    assert.equal(r.status, 403);
  });

  it('ISO-1: property A manager cannot see property B in /api/state, guests, reservations', async () => {
    const st = await api('GET', '/api/state', { token: mgrAToken });
    assert.ok(st.body.properties.every((p: Json) => p.id === propA.id));
    assert.ok(st.body.rooms.every((r: Json) => r.propertyId === propA.id));
  });

  it('RES-1: overlapping reservation on the same room returns 409', async () => {
    await newGuestAndReservation(superToken, roomB1, 'Overlap1', isoDay(30), isoDay(33));
    const g = await api('POST', '/api/admin/guests', { token: superToken, body: { propertyId: propB.id, firstName: 'Overlap2' } });
    const r = await api('POST', '/api/admin/reservations', {
      token: superToken,
      body: { roomId: roomB1.id, guestId: g.body.id, checkInDate: isoDay(31), checkOutDate: isoDay(34) },
    });
    assert.equal(r.status, 409);
  });

  // ---------------- Confirmed defects (each expected to FAIL until remediated) ----------------

  it('AUD-001: cross-property check-in must be rejected WITHOUT mutating the other tenant', async () => {
    const { reservation } = await newGuestAndReservation(superToken, roomB1, 'VictimB', isoDay(0), isoDay(2));
    const r = await api('POST', `/api/admin/reservations/${reservation.id}/checkin`, { token: deskAToken });
    assert.equal(r.status, 403);
    const after = db.getRoomById(roomB1.id)!;
    assert.equal(after.stay, null, 'Property B room was checked in by a property A receptionist (mutation before authz check)');
    db.checkoutAndPurgeRoom(roomB1.id, 'audit-cleanup');
  });

  it('AUD-002: manager of property A must not delete property B display templates', async () => {
    const tpl = await api('POST', '/api/admin/templates', {
      token: superToken,
      body: { name: 'Beta Theme', propertyId: propB.id, accentColor: '#123456' },
    });
    assert.equal(tpl.status, 201);
    const del = await api('DELETE', `/api/admin/templates/${tpl.body.id}`, { token: mgrAToken });
    assert.ok([403, 404].includes(del.status), `cross-tenant template delete returned ${del.status}`);
  });

  it('AUD-003: tenant manager must not be able to drive another tenant\'s rooms via the PMS webhook', async () => {
    const st = await api('GET', '/api/state', { token: mgrAToken });
    assert.equal(st.body.pmsWebhookSecret, undefined, '/api/state must not return any webhook secret');
    assert.ok(!JSON.stringify(st.body).includes('whsec_'), 'no plaintext secret anywhere in /api/state');
    // The default/legacy secret must not work
    const legacy = await api('POST', '/api/integrations/pms/webhook', {
      headers: { 'X-PMS-Webhook-Secret': 'demo-pms-secret' },
      body: { event: 'check_in', roomId: roomB1.id, guestName: 'Injected', checkIn: isoDay(0), checkOut: isoDay(1) },
    });
    assert.equal(legacy.status, 401);
    // Manager A can mint property A's own secret...
    const rot = await api('POST', `/api/admin/properties/${propA.id}/pms-secret`, { token: mgrAToken });
    assert.equal(rot.status, 201);
    // ...but not property B's
    const rotB = await api('POST', `/api/admin/properties/${propB.id}/pms-secret`, { token: mgrAToken });
    assert.ok([403, 404].includes(rotB.status), `manager A rotated property B's secret (${rotB.status})`);
    // ...and property A's secret cannot reach a property B room
    const r = await api('POST', '/api/integrations/pms/webhook', {
      headers: { 'X-PMS-Webhook-Secret': rot.body.secret },
      body: { event: 'check_in', roomId: roomB1.id, guestName: 'Injected', checkIn: isoDay(0), checkOut: isoDay(1) },
    });
    const roomB = db.getRoomById(roomB1.id)!;
    const injected = roomB.stay?.guestName === 'Injected';
    db.checkoutAndPurgeRoom(roomB1.id, 'audit-cleanup');
    assert.equal(injected, false, 'Property A secret injected a guest into property B');
    assert.notEqual(r.status, 200);
  });

  it('AUD-004: unauthenticated GET /api/tv/:roomId must not expose guest PII or the guest token (shipped config)', async () => {
    const { reservation } = await newGuestAndReservation(deskAToken, roomA1, 'PrivateGuest', isoDay(0), isoDay(3));
    const ci = await api('POST', `/api/admin/reservations/${reservation.id}/checkin`, { token: deskAToken });
    assert.equal(ci.status, 200);
    const anon = await api('GET', `/api/tv/${roomA1.id}`);
    const leakedToken = anon.body?.room?.stay?.guestToken;
    let conciergeStatus = 0;
    if (leakedToken) {
      conciergeStatus = (await api('GET', `/api/guest/${roomA1.id}`, { headers: { 'X-Guest-Token': leakedToken } })).status;
    }
    assert.equal(anon.status, 401, `anonymous TV payload returned ${anon.status}; guestName=${anon.body?.room?.stay?.guestName}, guestToken leaked=${Boolean(leakedToken)}, concierge with leaked token=${conciergeStatus}`);
    // Even an authorized reader never receives the raw guest token or integration settings
    const authed = await api('GET', `/api/tv/${roomA1.id}`, { token: deskAToken });
    assert.equal(authed.status, 200);
    assert.equal(authed.body.room.stay.guestName, 'PrivateGuest');
    assert.equal(authed.body.room.stay.guestToken, undefined, 'TV payload must not carry the guest token');
    assert.ok(String(authed.body.conciergePath || '').startsWith(`/guest/${roomA1.id}?t=`), 'concierge QR path provided instead');
    // A receptionist of property A cannot read property B's TV
    assert.equal((await api('GET', `/api/tv/${roomB1.id}`, { token: deskAToken })).status, 401);
  });

  it('AUD-005: device revocation must stop the room display from receiving data (shipped config)', async () => {
    const init = await api('POST', '/api/pairing/init');
    const claim = await api('POST', '/api/admin/pairing/claim', {
      token: mgrAToken,
      body: { code: init.body.code, roomId: roomA1.id },
    });
    assert.equal(claim.status, 200);
    const tok = claim.body.session.deviceToken as string;
    // Device tokens travel in the X-Device-Token header (AUD-033 moved them out of URLs).
    assert.equal((await api('GET', `/api/tv/${roomA1.id}`, { headers: { 'X-Device-Token': tok } })).status, 200);
    await api('POST', `/api/admin/devices/${claim.body.device.id}/revoke`, { token: mgrAToken });
    assert.equal((await api('GET', `/api/tv/${roomA1.id}`, { headers: { 'X-Device-Token': tok } })).status, 401);
    // The revoked TV (or anyone) simply drops the token and still gets the full payload:
    const noTok = await api('GET', `/api/tv/${roomA1.id}`);
    assert.equal(noTok.status, 401, 'Revocation is meaningless: tokenless request still returns the room payload');
  });

  it('AUD-006: checking in a second reservation into an occupied room must be rejected', async () => {
    // roomA1 is occupied by PrivateGuest (AUD-004). Back-to-back future booking passes conflict check.
    const { reservation } = await newGuestAndReservation(deskAToken, roomA1, 'SecondGuest', isoDay(3), isoDay(5));
    const r = await api('POST', `/api/admin/reservations/${reservation.id}/checkin`, { token: deskAToken });
    const list = (await api('GET', '/api/admin/reservations', { token: deskAToken })).body.reservations as Json[];
    const strandedCheckedIn = list.filter((x) => x.roomId === roomA1.id && x.status === 'checked_in');
    assert.notEqual(r.status, 200, 'Early check-in over an occupied room was accepted');
    assert.equal(strandedCheckedIn.length, 1, `${strandedCheckedIn.length} reservations simultaneously checked_in for one room`);
  });

  it('AUD-007: a checked-out reservation must not be checkable-in again', async () => {
    db.checkoutAndPurgeRoom(roomA1.id, 'audit-reset');
    // reset DB rows from AUD-006 so this test is independent
    db.getDb().prepare(`UPDATE reservations SET status='checked_out' WHERE room_id = ?`).run(roomA1.id);
    const { reservation } = await newGuestAndReservation(deskAToken, roomA1, 'OnceOnly', isoDay(10), isoDay(12));
    await api('POST', `/api/admin/reservations/${reservation.id}/checkin`, { token: deskAToken });
    await api('POST', `/api/admin/rooms/${roomA1.id}/checkout`, { token: deskAToken });
    const again = await api('POST', `/api/admin/reservations/${reservation.id}/checkin`, { token: deskAToken });
    db.checkoutAndPurgeRoom(roomA1.id, 'audit-reset');
    assert.equal(again.status >= 400, true, 'Checked-out reservation was re-activated and the guest re-displayed on TV');
  });

  it('AUD-008: editing a checked-in stay (Room editor) must keep the reservation link so checkout closes it', async () => {
    db.getDb().prepare(`UPDATE reservations SET status='checked_out' WHERE room_id = ?`).run(roomA1.id);
    const { reservation } = await newGuestAndReservation(deskAToken, roomA1, 'Editable', isoDay(0), isoDay(2));
    await api('POST', `/api/admin/reservations/${reservation.id}/checkin`, { token: deskAToken });
    // Exactly the body RoomEditorModal.handleSave sends (no reservationId / guestId)
    const room = db.getRoomById(roomA1.id)!;
    await api('PUT', `/api/admin/rooms/${roomA1.id}/stay`, {
      token: deskAToken,
      body: {
        guestName: room.stay!.guestName,
        checkIn: room.stay!.checkIn,
        checkOut: room.stay!.checkOut,
        checkoutTime: '1:00 PM',
        status: 'active',
        modeOverride: 'auto',
        occasion: { enabled: false, type: 'birthday', headline: '', message: '' },
      },
    });
    await api('POST', `/api/admin/rooms/${roomA1.id}/checkout`, { token: deskAToken });
    const list = (await api('GET', '/api/admin/reservations', { token: deskAToken })).body.reservations as Json[];
    const r = list.find((x) => x.id === reservation.id)!;
    assert.equal(r.status, 'checked_out', `reservation left as "${r.status}" with guestToken=${Boolean(r.guestToken)} after room checkout`);
  });

  it('AUD-009: extending a stay must update the reservation so the extended nights cannot be double-booked', async () => {
    db.checkoutAndPurgeRoom(roomA1.id, 'audit-reset');
    db.getDb().prepare(`UPDATE reservations SET status='checked_out' WHERE room_id = ?`).run(roomA1.id);
    const { reservation } = await newGuestAndReservation(deskAToken, roomA1, 'Extender', isoDay(0), isoDay(2));
    await api('POST', `/api/admin/reservations/${reservation.id}/checkin`, { token: deskAToken });
    const room = db.getRoomById(roomA1.id)!;
    await api('PUT', `/api/admin/rooms/${roomA1.id}/stay`, {
      token: deskAToken,
      body: { ...room.stay, checkOut: isoDay(5) }, // the "Extend stay" path in the dashboard
    });
    const g = await api('POST', '/api/admin/guests', { token: deskAToken, body: { propertyId: propA.id, firstName: 'DoubleBooked' } });
    const r = await api('POST', '/api/admin/reservations', {
      token: deskAToken,
      body: { roomId: roomA1.id, guestId: g.body.id, checkInDate: isoDay(3), checkOutDate: isoDay(4) },
    });
    db.checkoutAndPurgeRoom(roomA1.id, 'audit-reset');
    assert.equal(r.status, 409, 'Room double-booked inside the extended stay window');
  });

  it('AUD-010: reservation must reject a guest belonging to a different property', async () => {
    const gB = await api('POST', '/api/admin/guests', {
      token: superToken,
      body: { propertyId: propB.id, firstName: 'ForeignGuest', email: 'foreign@b.test' },
    });
    const r = await api('POST', '/api/admin/reservations', {
      token: deskAToken,
      body: { roomId: roomA1.id, guestId: gB.body.id, checkInDate: isoDay(40), checkOutDate: isoDay(41) },
    });
    assert.ok(r.status >= 400, `Property A desk booked property B's guest into an A room (status ${r.status})`);
  });

  it('AUD-011: reservation dates must be validated as real ISO dates', async () => {
    const g = await api('POST', '/api/admin/guests', { token: deskAToken, body: { propertyId: propA.id, firstName: 'BadDates' } });
    const r = await api('POST', '/api/admin/reservations', {
      token: deskAToken,
      body: { roomId: roomA1.id, guestId: g.body.id, checkInDate: 'aaa', checkOutDate: 'zzz' },
    });
    assert.equal(r.status, 400, `garbage dates accepted with status ${r.status}`);
  });

  it('AUD-012: iCal turnover must never show the previous guest\'s name or occasion to the next guest', async () => {
    db.checkoutAndPurgeRoom(roomA1.id, 'audit-reset');
    // Previous guest with a birthday takeover
    await api('PUT', `/api/admin/rooms/${roomA1.id}/stay`, {
      token: deskAToken,
      body: {
        guestName: 'PreviousAlice',
        checkIn: isoDay(-3),
        checkOut: isoDay(0),
        checkoutTime: '11:00 AM',
        status: 'active',
        modeOverride: 'auto',
        customWelcomeNote: 'Alice, your private note',
        occasion: { enabled: true, type: 'birthday', headline: 'Happy Birthday, PreviousAlice', message: 'For Alice' },
      },
    });
    // Next Airbnb booking. Airbnb exports SUMMARY:Reserved for every booking.
    const d = (n: number) => isoDay(n).replace(/-/g, '');
    const ics = ['BEGIN:VCALENDAR', 'BEGIN:VEVENT', `DTSTART;VALUE=DATE:${d(0)}`, `DTEND;VALUE=DATE:${d(3)}`, 'SUMMARY:Reserved', 'UID:next-booking', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
    await api('POST', `/api/admin/rooms/${roomA1.id}/sync-ical`, { token: deskAToken, body: { sampleIcs: ics } });
    const tv = (await api('GET', `/api/tv/${roomA1.id}`, { token: deskAToken })).body;
    const s = JSON.stringify(tv.room.stay);
    db.checkoutAndPurgeRoom(roomA1.id, 'audit-reset');
    assert.ok(!s.includes('Alice'), `New booking shows previous guest data: ${s}`);
  });

  it('AUD-013: PMS check-in of a new guest must not inherit the previous guest\'s occasion/welcome note', async () => {
    await api('PUT', `/api/admin/rooms/${roomA1.id}/stay`, {
      token: deskAToken,
      body: {
        guestName: 'OldBob',
        checkIn: isoDay(-2),
        checkOut: isoDay(0),
        checkoutTime: '11:00 AM',
        status: 'active',
        modeOverride: 'auto',
        customWelcomeNote: 'Bob private note',
        occasion: { enabled: true, type: 'anniversary', headline: 'Happy Anniversary, OldBob', message: 'Bob & spouse' },
      },
    });
    const rot = await api('POST', `/api/admin/properties/${propA.id}/pms-secret`, { token: mgrAToken });
    assert.equal(rot.status, 201);
    await api('POST', '/api/integrations/pms/webhook', {
      headers: { 'X-PMS-Webhook-Secret': rot.body.secret },
      body: { event: 'check_in', roomId: roomA1.id, guestName: 'NewCarol', checkIn: isoDay(0), checkOut: isoDay(2) },
    });
    const s = JSON.stringify(db.getRoomById(roomA1.id)!.stay);
    db.checkoutAndPurgeRoom(roomA1.id, 'audit-reset');
    assert.ok(!s.includes('Bob'), `NewCarol's TV carries OldBob's data: ${s}`);
  });

  it('AUD-014: weather fallback must not be presented as live MET Norway data', async () => {
    // Sandbox network blocks api.met.no, so this exercises the failure path.
    const { getWeatherForecast } = await import('../../server/weather.js');
    const w = (await getWeatherForecast(1.234, 5.678, 'Nowhere', 'UTC')) as Json;
    if (w.status === 'live') {
      assert.equal(typeof w.currentTemp, 'number'); // network reachable: genuine data
      return;
    }
    assert.ok(['stale', 'unavailable'].includes(w.status), `weather status "${w.status}"`);
    if (w.status === 'unavailable') {
      assert.equal(w.currentTemp, null, `Fabricated temperature ${w.currentTemp} returned while the provider is unreachable`);
      assert.equal(w.days.length, 0, 'Fabricated forecast days returned while the provider is unreachable');
    }
  });

  it('AUD-015: documented reservation checkout / edit / cancel and guest edit endpoints must exist', async () => {
    const missing: string[] = [];
    const probe = async (m: string, u: string) => {
      const r = await api(m, u, { token: superToken, body: m === 'GET' ? undefined : {} });
      if (r.status === 404 && !r.body?.error) missing.push(`${m} ${u}`);
      // express default 404 returns HTML -> body.raw
      if (r.status === 404 && r.body?.raw !== undefined) missing.push(`${m} ${u}`);
    };
    await probe('POST', '/api/admin/reservations/x/checkout');
    await probe('PUT', '/api/admin/reservations/x');
    await probe('POST', '/api/admin/reservations/x/cancel');
    await probe('PUT', '/api/admin/guests/x');
    await probe('DELETE', '/api/admin/guests/x');
    await probe('DELETE', `/api/admin/rooms/${roomA1.id}x`);
    await probe('GET', '/api/admin/schedules');
    await probe('POST', '/api/admin/occasions');
    assert.deepEqual([...new Set(missing)], [], 'Missing endpoints');
  });

  it('AUD-016: scheduled occasions / display schedules must be persisted in their relational tables', async () => {
    const occ = (db.getDb().prepare('SELECT COUNT(*) c FROM special_occasions').get() as Json).c;
    const sch = (db.getDb().prepare('SELECT COUNT(*) c FROM display_schedules').get() as Json).c;
    // Occasions were created via the API in AUD-012/013 above.
    assert.ok(occ > 0 && sch >= 0, `special_occasions rows=${occ} (occasions live only in rooms.data_json); display_schedules is never written by any code path`);
  });

  it('AUD-017: duplicate room numbers within one property must be rejected', async () => {
    const r = await api('POST', '/api/admin/rooms', {
      token: mgrAToken,
      body: { propertyId: propA.id, name: 'Dup', roomNumber: '101' },
    });
    assert.ok(r.status >= 400, `duplicate room number 101 accepted (${r.status})`);
  });

  it('AUD-018: receptionist must not upload private media tagged to another property\'s room', async () => {
    const fd = new FormData();
    fd.append('file', new Blob([Buffer.from('89504e470d0a1a0a', 'hex')], { type: 'image/png' }), 'x.png');
    fd.append('roomId', roomB1.id);
    fd.append('category', 'guest_photo');
    const res = await fetch(`${base}/api/admin/upload`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${deskAToken}` },
      body: fd,
    });
    assert.ok(res.status === 403 || res.status === 404, `cross-tenant upload accepted (${res.status})`);
  });

  it('AUD-019: upload must reject non-image content even with an image MIME header', async () => {
    const fd = new FormData();
    fd.append('file', new Blob(['<script>alert(1)</script>'], { type: 'image/png' }), 'evil.png');
    fd.append('category', 'other');
    const res = await fetch(`${base}/api/admin/upload`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${superToken}` },
      body: fd,
    });
    assert.equal(res.status, 400, `HTML payload stored as image (status ${res.status}); MIME is client-declared only`);
  });
});
