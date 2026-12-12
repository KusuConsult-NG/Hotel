/**
 * P3 hardening (2026-12-12):
 *  - Staff tokens follow the live account: a removed or deactivated user is refused at once,
 *    and a role or property change applies on the next request (previously the token kept its
 *    old rights until it expired).
 *  - Date-picker defaults use the property's calendar date, not UTC (AUD-036 follow-up).
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import type { Server } from 'node:http';
import { after, before, describe, it } from 'node:test';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hotel-tv-p3-'));
process.env.DB_PATH = path.join(tmpDir, 'p3.db');
process.env.UPLOADS_DIR = path.join(tmpDir, 'uploads');
process.env.JWT_SECRET = 'p3-hardening-test-jwt-secret-0123456789abcdef';
process.env.DEFAULT_ADMIN_PASSWORD = 'p3-bootstrap-admin-pass';
delete process.env.PMS_WEBHOOK_SECRET;

const { createApp } = await import('../server/index.js');
const db = await import('../server/db.js');
const { zonedDateFromToday } = await import('../server/time.js');

type Json = Record<string, any>;
let server: Server;
let base = '';
let superToken = '';
let propA: Json;
let propB: Json;

async function api(method: string, url: string, token?: string, body?: unknown) {
  const res = await fetch(`${base}${url}`, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  return { status: res.status, body: (text ? JSON.parse(text) : {}) as Json };
}
async function staff(email: string, role: string, p: Json) {
  const r = await api('POST', '/api/admin/users', superToken, { email, name: email, password: 'p3-pass-123', role, propertyId: p.id });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const login = await api('POST', '/api/auth/login', undefined, { email, password: 'p3-pass-123' });
  return { id: r.body.id as string, token: login.body.token as string };
}

describe('P3 hardening', () => {
  before(async () => {
    const { app } = createApp();
    server = app.listen(0);
    await new Promise((r) => server.once('listening', r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    superToken = (await api('POST', '/api/auth/login', undefined, { email: 'admin@smarthoteltv.com', password: 'p3-bootstrap-admin-pass' })).body.token;
    propA = (await api('POST', '/api/admin/properties', superToken, { name: 'P3 A', type: 'hotel' })).body;
    propB = (await api('POST', '/api/admin/properties', superToken, { name: 'P3 B', type: 'hotel' })).body;
  });

  after(async () => {
    server.closeAllConnections?.();
    await new Promise((r) => server.close(r));
    db.resetDbConnection();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('P3-JWT-a: a removed staff member is refused immediately, not when the token expires', async () => {
    const desk = await staff('desk-removed@p3.test', 'receptionist', propA);
    assert.equal((await api('GET', '/api/admin/reservations', desk.token)).status, 200);
    assert.equal((await api('DELETE', `/api/admin/users/${desk.id}`, superToken)).status, 200);
    assert.equal((await api('GET', '/api/admin/reservations', desk.token)).status, 401);
    assert.equal((await api('GET', '/api/state', desk.token)).status, 401);
  });

  it('P3-JWT-b: a deactivated account is refused immediately', async () => {
    const mgr = await staff('mgr-deactivated@p3.test', 'manager', propA);
    assert.equal((await api('GET', '/api/admin/users', mgr.token)).status, 200);
    db.getDb().prepare('UPDATE users SET is_active = 0 WHERE id = ?').run(mgr.id);
    assert.equal((await api('GET', '/api/admin/users', mgr.token)).status, 401);
  });

  it('P3-JWT-c: role and property changes apply on the next request', async () => {
    const mgr = await staff('mgr-demoted@p3.test', 'manager', propA);
    assert.equal((await api('GET', '/api/admin/users', mgr.token)).status, 200, 'manager may list staff');
    db.getDb().prepare(`UPDATE users SET role = 'receptionist' WHERE id = ?`).run(mgr.id);
    assert.equal((await api('GET', '/api/admin/users', mgr.token)).status, 403, 'demotion applies to the old token');

    const desk = await staff('desk-moved@p3.test', 'receptionist', propA);
    const seenBefore = (await api('GET', '/api/state', desk.token)).body.properties.map((p: Json) => p.id);
    assert.deepEqual(seenBefore, [propA.id]);
    db.getDb().prepare('UPDATE users SET property_id = ? WHERE id = ?').run(propB.id, desk.id);
    const seenAfter = (await api('GET', '/api/state', desk.token)).body.properties.map((p: Json) => p.id);
    assert.deepEqual(seenAfter, [propB.id], 'moved staff see only the new property');
  });

  it('P3-TZ: date defaults are the property calendar date, not the UTC date', () => {
    // 2026-12-12 23:30 UTC is already 13 December in Lagos (UTC+1) and still 12 December in Honolulu.
    const instant = new Date('2026-12-12T23:30:00Z');
    assert.equal(zonedDateFromToday('Africa/Lagos', 0, instant), '2026-12-13');
    assert.equal(zonedDateFromToday('Pacific/Honolulu', 0, instant), '2026-12-12');
    assert.equal(zonedDateFromToday('Africa/Lagos', 2, instant), '2026-12-15');
    assert.equal(zonedDateFromToday('Africa/Lagos', 20, new Date('2026-12-20T12:00:00Z')), '2027-01-09', 'crosses the year');
    assert.equal(zonedDateFromToday('Not/AZone', 0, instant), zonedDateFromToday(undefined, 0, instant), 'bad zone falls back safely');
  });
});
