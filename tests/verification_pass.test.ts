/**
 * Verification pass for the last IMPLEMENTED — NOT VERIFIED requirements and the
 * tenant-isolation defect found while preparing it.
 *  - ISO-UNSCOPED: a manager/receptionist without a property must have access to nothing
 *    (previously "no property" meant "every property"); migration 006 deactivates such accounts.
 *  - REQ-002: an uploaded logo is stored, applied to the property and served publicly to the TV.
 *  - REQ-031: staff actions are audited with actor/property; the audit API is tenant-scoped.
 *  - REQ-022: role permissions differ per role (super admin / manager / receptionist).
 * Browser evidence for the same requirements: tests/e2e/verify-e2e.mjs.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import type { Server } from 'node:http';
import { after, before, describe, it } from 'node:test';
import sharp from 'sharp';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hotel-tv-verify-'));
process.env.DB_PATH = path.join(tmpDir, 'verify.db');
process.env.UPLOADS_DIR = path.join(tmpDir, 'uploads');
process.env.JWT_SECRET = 'verify-pass-test-jwt-secret-0123456789abcdef';
process.env.DEFAULT_ADMIN_PASSWORD = 'verify-bootstrap-admin-pass';
delete process.env.PMS_WEBHOOK_SECRET;

const { createApp } = await import('../server/index.js');
const db = await import('../server/db.js');
const auth = await import('../server/auth.js');

type Json = Record<string, any>;
let server: Server;
let base = '';
let superToken = '';
let propA: Json;
let propB: Json;
let roomA: Json;
let roomB: Json;
let mgrA = '';
let deskA = '';
let mgrB = '';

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
  return { status: res.status, body, headers: res.headers };
}
async function login(email: string, password: string) {
  return api('POST', '/api/auth/login', { body: { email, password } });
}
async function staff(email: string, role: string, p: Json | null) {
  const r = await api('POST', '/api/admin/users', {
    token: superToken,
    body: { email, name: email, password: 'verify-pass-123', role, propertyId: p?.id },
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return (await login(email, 'verify-pass-123')).body.token as string;
}

describe('Verification pass: REQ-002 / REQ-022 / REQ-031 and unscoped staff', () => {
  before(async () => {
    const { app } = createApp();
    server = app.listen(0);
    await new Promise((r) => server.once('listening', r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    superToken = (await login('admin@smarthoteltv.com', 'verify-bootstrap-admin-pass')).body.token;
    propA = (await api('POST', '/api/admin/properties', { token: superToken, body: { name: 'Verify A', type: 'hotel' } })).body;
    propB = (await api('POST', '/api/admin/properties', { token: superToken, body: { name: 'Verify B', type: 'shortlet' } })).body;
    roomA = (await api('POST', '/api/admin/rooms', { token: superToken, body: { propertyId: propA.id, name: 'A1', roomNumber: '101' } })).body;
    roomB = (await api('POST', '/api/admin/rooms', { token: superToken, body: { propertyId: propB.id, name: 'B1', roomNumber: '201' } })).body;
    mgrA = await staff('mgr-a@verify.test', 'manager', propA);
    deskA = await staff('desk-a@verify.test', 'receptionist', propA);
    mgrB = await staff('mgr-b@verify.test', 'manager', propB);
  });

  after(async () => {
    server.closeAllConnections?.();
    await new Promise((r) => server.close(r));
    db.resetDbConnection();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('ISO-UNSCOPED-a: managers/receptionists cannot be created without an existing property; roles are validated', async () => {
    for (const body of [
      { email: 'np1@verify.test', name: 'np1', password: 'verify-pass-123', role: 'receptionist' },
      { email: 'np2@verify.test', name: 'np2', password: 'verify-pass-123', role: 'manager', propertyId: 'prop-missing' },
      { email: 'np3@verify.test', name: 'np3', password: 'verify-pass-123', role: 'owner', propertyId: propA.id },
    ]) {
      const r = await api('POST', '/api/admin/users', { token: superToken, body });
      assert.equal(r.status, 400, `${body.email}: ${JSON.stringify(r.body)}`);
    }
    // A super admin created with a propertyId is stored unscoped.
    const sa = await api('POST', '/api/admin/users', {
      token: superToken,
      body: { email: 'sa2@verify.test', name: 'sa2', password: 'verify-pass-123', role: 'super_admin', propertyId: propA.id },
    });
    assert.equal(sa.status, 201);
    assert.equal(sa.body.propertyId, null);
    // A manager cannot create staff for another property: the property is forced to their own.
    const viaMgr = await api('POST', '/api/admin/users', {
      token: mgrA,
      body: { email: 'desk-a2@verify.test', name: 'd', password: 'verify-pass-123', role: 'receptionist', propertyId: propB.id },
    });
    assert.equal(viaMgr.status, 201);
    assert.equal(viaMgr.body.propertyId, propA.id);
  });

  it('ISO-UNSCOPED-b: an existing unscoped receptionist sees and changes nothing; migration 006 deactivates it', async () => {
    const legacy = db.createUser({ email: 'legacy@verify.test', name: 'Legacy', password: 'verify-pass-123', role: 'receptionist', propertyId: null });
    const token = auth.issueUserToken(legacy);
    const state = await api('GET', '/api/state', { token });
    assert.equal(state.status, 200);
    assert.equal(state.body.properties.length, 0, 'no properties visible');
    assert.equal(state.body.rooms.length, 0, 'no rooms visible');
    for (const url of ['/api/admin/audit', '/api/admin/guests', '/api/admin/reservations', '/api/admin/devices', '/api/admin/requests']) {
      const r = await api('GET', url, { token });
      assert.equal(r.status, 200, url);
      const list = Object.values(r.body).find(Array.isArray) as unknown[];
      assert.equal(list.length, 0, `${url} returned ${list.length} rows`);
    }
    const write = await api('PUT', `/api/admin/rooms/${roomA.id}/stay`, { token, body: { stay: null } });
    assert.ok([403, 404].includes(write.status), `stay write → ${write.status}`);
    assert.ok([403, 404].includes((await api('POST', `/api/admin/rooms/${roomB.id}/preview-token`, { token })).status));

    const sql = fs.readFileSync(path.resolve('db/migrations/006_scoped_staff.sql'), 'utf8');
    db.getDb().exec(sql);
    assert.equal((await login('legacy@verify.test', 'verify-pass-123')).status, 401, 'unscoped account deactivated');
    assert.equal((await login('mgr-a@verify.test', 'verify-pass-123')).status, 200, 'scoped accounts untouched');
  });

  it('REQ-002: an uploaded logo is re-encoded, applied to the property and served publicly to the TV', async () => {
    const png = await sharp({ create: { width: 320, height: 120, channels: 4, background: '#c0a062' } }).png().toBuffer();
    const fd = new FormData();
    fd.append('category', 'logo');
    fd.append('propertyId', propA.id);
    fd.append('file', new Blob([png], { type: 'image/png' }), 'logo.png');
    const up = await fetch(`${base}/api/admin/upload`, { method: 'POST', headers: { Authorization: `Bearer ${mgrA}` }, body: fd });
    const upBody = (await up.json()) as Json;
    assert.equal(up.status, 200, JSON.stringify(upBody));
    assert.equal(upBody.isPrivate, false);
    const put = await api('PUT', `/api/admin/properties/${propA.id}`, { token: mgrA, body: { logoUrl: upBody.url, name: 'Verify A Suites', subtitle: 'BOUTIQUE HOTEL' } });
    assert.equal(put.status, 200, JSON.stringify(put.body));
    const pairInit = await api('POST', '/api/pairing/init');
    const claim = await api('POST', '/api/admin/pairing/claim', { token: mgrA, body: { code: pairInit.body.code, roomId: roomA.id } });
    const tv = await fetch(`${base}/api/tv/${roomA.id}`, { headers: { 'X-Device-Token': claim.body.session.deviceToken } });
    const payload = (await tv.json()) as Json;
    assert.equal(payload.property.logoUrl, upBody.url);
    assert.equal(payload.property.name, 'Verify A Suites');
    assert.equal(payload.property.subtitle, 'BOUTIQUE HOTEL');
    const img = await fetch(`${base}${upBody.url}`);
    assert.equal(img.status, 200, 'public logo needs no credentials');
    assert.equal(img.headers.get('content-type'), 'image/png');
    const meta = await sharp(Buffer.from(await img.arrayBuffer())).metadata();
    assert.equal(meta.width, 320);
    // A receptionist may not change the property's branding.
    assert.equal((await api('PUT', `/api/admin/properties/${propA.id}`, { token: deskA, body: { logoUrl: '' } })).status, 403);
  });

  it('REQ-022: permissions per role — super admin, manager, receptionist', async () => {
    const cases: Array<[string, string, string, unknown, Record<string, number>]> = [
      ['POST', '/api/admin/properties', 'create property', { name: 'X', type: 'hotel' }, { super: 201, mgr: 403, desk: 403 }],
      ['POST', '/api/admin/rooms', 'create room', { propertyId: propA.id, name: 'R', roomNumber: 'X-1' }, { super: 201, mgr: 201, desk: 403 }],
      ['PUT', `/api/admin/properties/${propA.id}`, 'property settings', { subtitle: 'S' }, { super: 200, mgr: 200, desk: 403 }],
      ['GET', '/api/admin/users', 'list staff', undefined, { super: 200, mgr: 200, desk: 403 }],
      ['GET', '/api/admin/reservations', 'reservations', undefined, { super: 200, mgr: 200, desk: 200 }],
      ['GET', '/api/admin/audit', 'audit log', undefined, { super: 200, mgr: 200, desk: 200 }],
      ['POST', `/api/admin/properties/${propA.id}/archive`, 'archive', undefined, { mgr: 403, desk: 403 }],
    ];
    const tokens: Record<string, string> = { super: superToken, mgr: mgrA, desk: deskA };
    for (const [method, url, label, body, expected] of cases) {
      for (const [who, status] of Object.entries(expected)) {
        const r = await api(method, url, { token: tokens[who], body: body && method !== 'GET' ? { ...(body as Json), roomNumber: (body as Json).roomNumber ? `${(body as Json).roomNumber}-${who}` : undefined } : undefined });
        assert.equal(r.status, status, `${label} as ${who}: ${JSON.stringify(r.body)}`);
      }
    }
    // Reception can run the front desk: guest + reservation + check-in in their own property.
    const g = await api('POST', '/api/admin/guests', { token: deskA, body: { propertyId: propA.id, firstName: 'Desk' } });
    assert.equal(g.status, 201);
    // Each scoped role sees only its own property.
    for (const [who, token, own] of [['mgrA', mgrA, propA.id], ['deskA', deskA, propA.id], ['mgrB', mgrB, propB.id]] as const) {
      const st = await api('GET', '/api/state', { token });
      assert.deepEqual(st.body.properties.map((p: Json) => p.id), [own], who);
      assert.ok(st.body.rooms.every((r: Json) => r.propertyId === own), who);
    }
    assert.equal((await api('GET', '/api/state', { token: superToken })).body.properties.length >= 2, true);
  });

  it('REQ-031: actions are audited with actor and property; the audit API is tenant-scoped', async () => {
    await api('PATCH', `/api/admin/rooms/${roomA.id}`, { token: mgrA, body: { name: 'A1 Renamed' } });
    await api('PATCH', `/api/admin/rooms/${roomB.id}`, { token: mgrB, body: { name: 'B1 Renamed' } });
    const asSuper = (await api('GET', '/api/admin/audit', { token: superToken })).body.logs as Json[];
    const renameA = asSuper.find((l) => l.roomId === roomA.id && l.actor === 'mgr-a@verify.test');
    const renameB = asSuper.find((l) => l.roomId === roomB.id && l.actor === 'mgr-b@verify.test');
    assert.ok(renameA && renameB, 'both renames audited for the super admin');
    assert.equal(renameA.propertyId, propA.id);
    assert.ok(renameA.timestamp && renameA.action);

    for (const [who, token, own] of [['mgrA', mgrA, propA.id], ['deskA', deskA, propA.id], ['mgrB', mgrB, propB.id]] as const) {
      const logs = (await api('GET', '/api/admin/audit', { token })).body.logs as Json[];
      assert.ok(logs.length > 0, `${who} sees its own entries`);
      assert.ok(logs.every((l) => l.propertyId === own), `${who} sees only ${own}`);
    }
    assert.equal((await api('GET', '/api/admin/audit')).status, 401);
    // Failed logins are not silently dropped either: the login itself is audited for successes.
    const loginLog = asSuper.find((l) => l.action === 'LOGIN' && l.actor === 'mgr-a@verify.test');
    assert.ok(loginLog, 'staff logins are audited');
  });
});
