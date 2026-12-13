/**
 * Regression tests for the last two FAILED requirements after P2:
 *  - REQ-023: property archive / restore / permanent delete (migration 005).
 *  - REQ-015 / AUD-037: guide cards open with Enter/OK and apps never leave the kiosk
 *    (behaviour is verified in the browser by tests/e2e/final-e2e.mjs; here only the
 *    source-level guard that no code path opens a browser window).
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import type { Server } from 'node:http';
import { after, before, describe, it } from 'node:test';
import sharp from 'sharp';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hotel-tv-req023-'));
process.env.DB_PATH = path.join(tmpDir, 'req023.db');
process.env.UPLOADS_DIR = path.join(tmpDir, 'uploads');
process.env.JWT_SECRET = 'req023-test-jwt-secret-0123456789abcdef-xyz';
process.env.DEFAULT_ADMIN_PASSWORD = 'req023-bootstrap-admin-pass';
delete process.env.PMS_WEBHOOK_SECRET;

const { createApp } = await import('../server/index.js');
const db = await import('../server/db.js');
const { localDateInZone } = await import('../server/time.js');

type Json = Record<string, any>;
let server: Server;
let base = '';
let superToken = '';

async function api(
  method: string,
  url: string,
  opts: { token?: string; body?: unknown; headers?: Record<string, string> } = {}
) {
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

async function login(email: string, password: string) {
  const r = await api('POST', '/api/auth/login', { body: { email, password } });
  return r;
}

const isoDay = (offset: number) => localDateInZone(new Date(Date.now() + offset * 86400000), 'Africa/Lagos');

let seq = 0;
async function newProperty(name: string) {
  const r = await api('POST', '/api/admin/properties', { token: superToken, body: { name, type: 'hotel' } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body as Json;
}
async function newRoom(p: Json) {
  seq += 1;
  const r = await api('POST', '/api/admin/rooms', {
    token: superToken,
    body: { propertyId: p.id, name: `R23 Room ${seq}`, roomNumber: `R23-${seq}` },
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body as Json;
}
async function newGuest(p: Json, firstName: string) {
  const r = await api('POST', '/api/admin/guests', { token: superToken, body: { propertyId: p.id, firstName } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body as Json;
}
async function newReservation(room: Json, guest: Json, from = 0, to = 2) {
  const r = await api('POST', '/api/admin/reservations', {
    token: superToken,
    body: { roomId: room.id, guestId: guest.id, checkInDate: isoDay(from), checkOutDate: isoDay(to) },
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body as Json;
}
async function pairDevice(room: Json) {
  const init = await api('POST', '/api/pairing/init');
  const claim = await api('POST', '/api/admin/pairing/claim', {
    token: superToken,
    body: { code: init.body.code, roomId: room.id },
  });
  return claim;
}
async function createStaff(email: string, role: string, p: Json) {
  const r = await api('POST', '/api/admin/users', {
    token: superToken,
    body: { email, name: email, password: 'r23-password-123', role, propertyId: p.id },
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return (await login(email, 'r23-password-123')).body.token as string;
}
async function uploadPng(fields: Record<string, string>) {
  const png = await sharp({ create: { width: 8, height: 8, channels: 3, background: '#336699' } }).png().toBuffer();
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.append(k, v);
  fd.append('file', new Blob([png], { type: 'image/png' }), 'x.png');
  const res = await fetch(`${base}/api/admin/upload`, { method: 'POST', headers: { Authorization: `Bearer ${superToken}` }, body: fd });
  return { status: res.status, body: (await res.json()) as Json };
}
const count = (sql: string, ...args: string[]) =>
  Number((db.getDb().prepare(sql).get(...args) as { c: number }).c);

describe('REQ-023 property lifecycle and AUD-037 guide guard', () => {
  before(async () => {
    const { app } = createApp();
    server = app.listen(0);
    await new Promise((r) => server.once('listening', r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    superToken = (await login('admin@smarthoteltv.com', 'req023-bootstrap-admin-pass')).body.token;
  });

  after(async () => {
    server.closeAllConnections?.();
    await new Promise((r) => server.close(r));
    db.resetDbConnection();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('R23-a: migration 005 adds archived_at/archived_by to properties', () => {
    const cols = (db.getDb().prepare('PRAGMA table_info(properties)').all() as Array<{ name: string }>).map((c) => c.name);
    assert.ok(cols.includes('archived_at') && cols.includes('archived_by'), cols.join(','));
  });

  it('R23-b: archive is super-admin only and refused while a guest is resident or a reservation is open', async () => {
    const p = await newProperty('R23 Busy Hotel');
    const room = await newRoom(p);
    const mgr = await createStaff('mgr-busy@r23.test', 'manager', p);
    const desk = await createStaff('desk-busy@r23.test', 'receptionist', p);
    assert.equal((await api('POST', `/api/admin/properties/${p.id}/archive`, { token: mgr })).status, 403);
    assert.equal((await api('POST', `/api/admin/properties/${p.id}/archive`, { token: desk })).status, 403);
    assert.equal((await api('POST', `/api/admin/properties/${p.id}/archive`)).status, 401);
    assert.equal((await api('POST', '/api/admin/properties/prop-does-not-exist/archive', { token: superToken })).status, 404);

    // Future (created) reservation blocks archiving.
    const guest = await newGuest(p, 'Future');
    const res = await newReservation(room, guest, 3, 5);
    let r = await api('POST', `/api/admin/properties/${p.id}/archive`, { token: superToken });
    assert.equal(r.status, 409, JSON.stringify(r.body));
    assert.match(r.body.error, /open reservation/);

    // A checked-in guest blocks archiving.
    await api('POST', `/api/admin/reservations/${res.id}/cancel`, { token: superToken });
    // Cancelling the guest's only booking erased the profile (DEC-031), so a new guest is registered.
    const res2 = await newReservation(room, await newGuest(p, 'Resident'), 0, 2);
    assert.equal((await api('POST', `/api/admin/reservations/${res2.id}/checkin`, { token: superToken })).status, 200);
    r = await api('POST', `/api/admin/properties/${p.id}/archive`, { token: superToken });
    assert.equal(r.status, 409);
    assert.match(r.body.error, /1 occupied room/);
    assert.equal(db.isPropertyArchived(p.id), false);

    // After checkout it can be archived.
    assert.equal((await api('POST', `/api/admin/reservations/${res2.id}/checkout`, { token: superToken })).status, 200);
    r = await api('POST', `/api/admin/properties/${p.id}/archive`, { token: superToken });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.ok(r.body.archivedAt);
    assert.equal(r.body.archivedBy, 'admin@smarthoteltv.com');
    assert.equal((await api('POST', `/api/admin/properties/${p.id}/archive`, { token: superToken })).status, 409, 'already archived');
  });

  it('R23-c: archiving unpairs every TV (token 401, live stream revoked) and makes the property read-only', async () => {
    const p = await newProperty('R23 Archive Me');
    const other = await newProperty('R23 Other Tenant');
    const room = await newRoom(p);
    const room2 = await newRoom(p);
    const otherRoom = await newRoom(other);
    const mgr = await createStaff('mgr-arch@r23.test', 'manager', p);
    const otherMgr = await createStaff('mgr-other@r23.test', 'manager', other);
    const guest = await newGuest(p, 'Past');
    const claim = await pairDevice(room);
    assert.equal(claim.status, 200, JSON.stringify(claim.body));
    const deviceToken = claim.body.session.deviceToken as string;
    assert.equal((await api('GET', `/api/tv/${room.id}`, { headers: { 'X-Device-Token': deviceToken } })).status, 200);

    // Open the live stream so we can watch it being revoked.
    const ticket = (await api('POST', `/api/tv/${room.id}/stream-ticket`, { headers: { 'X-Device-Token': deviceToken } })).body.ticket;
    const ctrl = new AbortController();
    const stream = await fetch(`${base}/api/tv/${room.id}/stream?ticket=${ticket}`, { signal: ctrl.signal });
    assert.equal(stream.status, 200);
    const streamText = stream.text().catch(() => '');

    const r = await api('POST', `/api/admin/properties/${p.id}/archive`, { token: superToken });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const text = await Promise.race([streamText, new Promise<string>((res) => setTimeout(() => res('TIMEOUT'), 4000))]);
    ctrl.abort();
    assert.match(text, /event: revoke/);
    assert.match(text, /property_archived/);

    assert.equal((await api('GET', `/api/tv/${room.id}`, { headers: { 'X-Device-Token': deviceToken } })).status, 401, 'device token revoked');
    assert.equal(db.getDeviceById(claim.body.device.id)!.status, 'revoked');

    // Every write path into the archived property is refused with 409 PROPERTY_ARCHIVED.
    const writes: Array<[string, string, unknown, string]> = [
      ['POST', '/api/admin/rooms', { propertyId: p.id, name: 'Nope', roomNumber: 'X1' }, superToken],
      ['PUT', `/api/admin/properties/${p.id}`, { name: 'Renamed' }, superToken],
      ['PUT', `/api/admin/properties/${p.id}`, { name: 'Renamed' }, mgr],
      ['POST', '/api/admin/guests', { propertyId: p.id, firstName: 'New' }, mgr],
      ['PUT', `/api/admin/guests/${guest.id}`, { firstName: 'Edited' }, mgr],
      ['POST', '/api/admin/reservations', { roomId: room2.id, guestId: guest.id, checkInDate: isoDay(0), checkOutDate: isoDay(1) }, superToken],
      ['PATCH', `/api/admin/rooms/${room2.id}`, { name: 'Renamed room' }, mgr],
      ['PUT', `/api/admin/rooms/${room2.id}/stay`, { stay: null }, mgr],
      ['POST', '/api/admin/schedules', { propertyId: p.id, targetMode: 'maintenance', startAt: isoDay(1) + 'T10:00', endAt: isoDay(1) + 'T12:00' }, mgr],
      ['POST', `/api/admin/properties/${p.id}/pms-secret`, {}, superToken],
    ];
    for (const [method, url, body, token] of writes) {
      const w = await api(method, url, { token, body });
      assert.equal(w.status, 409, `${method} ${url} → ${w.status} ${JSON.stringify(w.body)}`);
      assert.equal(w.body.code, 'PROPERTY_ARCHIVED', `${method} ${url}`);
    }
    const init = await api('POST', '/api/pairing/init');
    const pair = await api('POST', '/api/admin/pairing/claim', { token: superToken, body: { code: init.body.code, roomId: room2.id } });
    assert.equal(pair.status, 409, 'cannot pair a TV into an archived property');
    assert.equal((await uploadPng({ category: 'background', propertyId: p.id })).status, 409, 'no uploads into an archived property');

    // The DB layer refuses the same writes even if a route forgot to check (iCal / PMS paths call these).
    assert.throws(() => db.addRoom(p.id, 'Direct', 'D1'), db.ConflictError);
    assert.throws(() => db.createGuest({ propertyId: p.id, firstName: 'Direct' }), db.ConflictError);

    // Reads keep working; the archived state is visible to the dashboard.
    const state = await api('GET', '/api/state', { token: mgr });
    assert.equal(state.status, 200);
    assert.ok(state.body.properties.find((x: Json) => x.id === p.id).archivedAt);

    // Another tenant's manager learns nothing: their scoped request is refused by scope, not by archive state.
    const leak = await api('PUT', `/api/admin/properties/${p.id}`, { token: otherMgr, body: { name: 'x' } });
    assert.equal(leak.status, 403);
    assert.notEqual(leak.body.code, 'PROPERTY_ARCHIVED');

    // Other properties are unaffected.
    assert.equal((await api('PATCH', `/api/admin/rooms/${otherRoom.id}`, { token: otherMgr, body: { name: 'Still editable' } })).status, 200);
  });

  it('R23-d: restore re-opens the property for writes; old TV tokens stay revoked', async () => {
    const p = await newProperty('R23 Restore Me');
    const room = await newRoom(p);
    const claim = await pairDevice(room);
    const deviceToken = claim.body.session.deviceToken as string;
    assert.equal((await api('POST', `/api/admin/properties/${p.id}/restore`, { token: superToken })).status, 409, 'not archived yet');
    const mgr = await createStaff('mgr-restore@r23.test', 'manager', p);
    assert.equal((await api('POST', `/api/admin/properties/${p.id}/archive`, { token: superToken })).status, 200);
    // No new staff accounts for an archived property either.
    const staff = await api('POST', '/api/admin/users', {
      token: superToken,
      body: { email: 'late@r23.test', name: 'late', password: 'r23-password-123', role: 'manager', propertyId: p.id },
    });
    assert.equal(staff.status, 409);
    assert.equal((await api('POST', `/api/admin/properties/${p.id}/restore`, { token: mgr })).status, 403);
    const r = await api('POST', `/api/admin/properties/${p.id}/restore`, { token: superToken });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.archivedAt, undefined);
    assert.equal((await api('PUT', `/api/admin/properties/${p.id}`, { token: mgr, body: { subtitle: 'BACK' } })).status, 200);
    await newRoom(p);
    assert.equal((await api('GET', `/api/tv/${room.id}`, { headers: { 'X-Device-Token': deviceToken } })).status, 401);
    assert.equal((await pairDevice(room)).status, 200, 'room can be paired again');
    const actions = db.getRecentAuditLogs(50, p.id).map((l) => l.action);
    assert.ok(actions.includes('ARCHIVE_PROPERTY') && actions.includes('RESTORE_PROPERTY'), actions.join(','));
  });

  it('R23-e: permanent delete needs archive + typed name, removes all property data and files, deactivates its staff', async () => {
    const p = await newProperty('R23 Delete Me');
    const keep = await newProperty('R23 Keep Me');
    const room = await newRoom(p);
    const keepRoom = await newRoom(keep);
    const mgr = await createStaff('mgr-del@r23.test', 'manager', p);
    const guest = await newGuest(p, 'Erase');
    const res = await newReservation(room, guest, 0, 1);
    assert.equal((await api('POST', `/api/admin/reservations/${res.id}/checkin`, { token: superToken })).status, 200);
    assert.equal((await api('POST', `/api/admin/reservations/${res.id}/checkout`, { token: superToken })).status, 200);
    await pairDevice(room);
    const up = await uploadPng({ category: 'background', propertyId: p.id });
    assert.equal(up.status, 200, JSON.stringify(up.body));
    const assetId = String(up.body.assetId);
    const filePath = path.join(process.env.UPLOADS_DIR!, db.getMediaAssetById(assetId)!.filename);
    assert.ok(fs.existsSync(filePath));
    db.createServiceRequest({ roomId: room.id, type: 'towels', title: 'Extra towels' });
    db.recordAnalyticsEvent(p.id, room.id, 'guide_open');
    const keepUp = await uploadPng({ category: 'background', propertyId: keep.id });
    const keepAsset = String(keepUp.body.assetId);

    // Not archived → refused.
    let r = await api('DELETE', `/api/admin/properties/${p.id}`, { token: superToken, body: { confirmName: p.name } });
    assert.equal(r.status, 409, JSON.stringify(r.body));
    assert.equal((await api('POST', `/api/admin/properties/${p.id}/archive`, { token: superToken })).status, 200);
    // Managers cannot delete; wrong confirmation → 400, nothing removed.
    assert.equal((await api('DELETE', `/api/admin/properties/${p.id}`, { token: mgr, body: { confirmName: p.name } })).status, 403);
    r = await api('DELETE', `/api/admin/properties/${p.id}`, { token: superToken, body: { confirmName: 'R23 Delete' } });
    assert.equal(r.status, 400);
    assert.ok(db.getPropertyById(p.id));

    r = await api('DELETE', `/api/admin/properties/${p.id}`, { token: superToken, body: { confirmName: p.name } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.deletedRooms, 1);
    assert.equal(r.body.deactivatedUsers, 1);

    assert.equal(db.getPropertyById(p.id), null);
    for (const table of ['rooms', 'guests', 'reservations', 'devices', 'amenities', 'house_rules', 'guest_guide_content',
      'checkout_checklist_items', 'wifi_configurations', 'integration_secrets', 'service_requests', 'analytics_events',
      'display_schedules', 'media_assets']) {
      assert.equal(count(`SELECT COUNT(*) AS c FROM ${table} WHERE property_id = ?`, p.id), 0, `${table} rows left`);
    }
    assert.equal(count('SELECT COUNT(*) AS c FROM device_sessions WHERE room_id = ?', room.id), 0);
    assert.equal(count('SELECT COUNT(*) AS c FROM special_occasions WHERE room_id = ?', room.id), 0);
    assert.equal(fs.existsSync(filePath), false, 'media file removed from disk');
    assert.equal((await login('mgr-del@r23.test', 'r23-password-123')).status, 401, 'scoped staff deactivated');
    const audit = db.getRecentAuditLogs(50).find((l) => l.action === 'DELETE_PROPERTY' && l.propertyId === p.id);
    assert.ok(audit, 'deletion audited');

    // The other property is untouched.
    assert.ok(db.getPropertyById(keep.id));
    assert.ok(db.getRoomById(keepRoom.id));
    assert.ok(db.getMediaAssetById(keepAsset));
    assert.equal((await api('DELETE', `/api/admin/properties/${p.id}`, { token: superToken, body: { confirmName: p.name } })).status, 404);
  });

  it('AUD-037 guard: no client code opens a browser window or tab (kiosk must stay in place)', () => {
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (/\.(tsx?|jsx?)$/.test(entry.name) && /window\.open\s*\(|target=["']_blank/.test(fs.readFileSync(full, 'utf8'))) {
          if (full.includes(`${path.sep}tv${path.sep}`)) offenders.push(full);
        }
      }
    };
    walk(path.resolve('src'));
    assert.deepEqual(offenders, []);
    const guide = fs.readFileSync(path.resolve('src/components/tv/GuestGuideModal.tsx'), 'utf8');
    assert.match(guide, /setDetailIdx\(focusedItemIdx\)/, 'Enter on a guide card opens its detail view');
  });
});
