/**
 * Independent QA audit — lifecycle, realtime, restart, production-boot tests.
 * Assertions encode REQUIRED behaviour; failures are confirmed defects (AUD-xxx).
 * Run: npm run test:audit
 */
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import type { Server } from 'node:http';
import { after, before, describe, it } from 'node:test';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hotel-tv-audit-life-'));
process.env.DB_PATH = path.join(tmpDir, 'life.db');
process.env.UPLOADS_DIR = path.join(tmpDir, 'uploads');
process.env.JWT_SECRET = 'independent-audit-lifecycle-secret-0123456789';
delete process.env.REQUIRE_DEVICE_TOKEN;
process.env.DEFAULT_ADMIN_PASSWORD = 'audit-lifecycle-admin-pass';

const { createApp } = await import('../../server/index.js');
const db = await import('../../server/db.js');
const { formatWifiQrString } = await import('../../src/lib/api.js');

let server: Server;
let base = '';
let token = '';

async function api(method: string, url: string, body?: unknown) {
  const res = await fetch(`${base}${url}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const t = await res.text();
  return { status: res.status, body: t ? JSON.parse(t) : {} };
}
const isoDay = (o: number) => new Date(Date.now() + o * 86400000).toISOString().slice(0, 10);

describe('Independent audit — lifecycle / realtime / restart / production boot', () => {
  before(async () => {
    const { app } = createApp();
    server = app.listen(0);
    await new Promise((r) => server.once('listening', r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const l = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'admin@smarthoteltv.com', password: 'audit-lifecycle-admin-pass' }),
    });
    token = (await l.json()).token;
  });
  after(async () => {
    server.closeAllConnections?.();
    await new Promise((r) => server.close(r));
    db.resetDbConnection();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('LIFE-1: full lifecycle via HTTP — create → check-in → welcome payload → checkout → vacant, token revoked', async () => {
    const p = (await api('POST', '/api/admin/properties', { name: 'Life Prop', type: 'shortlet', wifiSsid: 'LifeNet', wifiPassword: 'pw;1' })).body;
    const room = (await api('POST', '/api/admin/rooms', { propertyId: p.id, name: 'L1', roomNumber: '1' })).body;
    const g = (await api('POST', '/api/admin/guests', { propertyId: p.id, firstName: 'Tolu', lastName: 'A' })).body;
    const res = (await api('POST', '/api/admin/reservations', { roomId: room.id, guestId: g.id, checkInDate: isoDay(0), checkOutDate: isoDay(3) })).body;
    assert.equal(res.status, 'created');
    assert.equal((await api('POST', `/api/admin/reservations/${res.id}/checkin`)).status, 200);
    const tv = (await api('GET', `/api/tv/${room.id}`)).body;
    assert.equal(tv.resolvedMode, 'welcome');
    assert.equal(tv.room.stay.guestName, 'Tolu');
    assert.equal(tv.room.stay.checkIn, isoDay(0));
    assert.equal(tv.room.stay.checkOut, isoDay(3));
    assert.equal(tv.effectiveWifi.ssid, 'LifeNet');
    assert.equal(tv.room.stay.guestToken, undefined, 'raw guest token is not part of the TV payload');
    const gt = new URL(tv.conciergePath, base).searchParams.get('t');
    assert.ok(gt, 'concierge QR path carries the stay token');
    assert.equal((await fetch(`${base}/api/guest/${room.id}`, { headers: { 'X-Guest-Token': gt! } })).status, 200);
    assert.equal((await api('POST', `/api/admin/rooms/${room.id}/checkout`)).status, 200);
    const tv2 = (await api('GET', `/api/tv/${room.id}`)).body;
    assert.equal(tv2.resolvedMode, 'vacant');
    assert.equal(tv2.room.stay, null);
    assert.equal((await fetch(`${base}/api/guest/${room.id}`, { headers: { 'X-Guest-Token': gt! } })).status, 401);
  });

  it('SSE-1: TV stream receives a live update containing the newly checked-in guest', async () => {
    const p = (await api('POST', '/api/admin/properties', { name: 'SSE Prop', type: 'hotel' })).body;
    const room = (await api('POST', '/api/admin/rooms', { propertyId: p.id, name: 'S1', roomNumber: '1' })).body;
    const ctrl = new AbortController();
    // Unauthenticated streams are refused (device tokens are mandatory)...
    assert.equal((await fetch(`${base}/api/tv/${room.id}/stream`)).status, 401);
    // ...an admin preview uses a short-lived, room-scoped preview token
    const pv = (await api('POST', `/api/admin/rooms/${room.id}/preview-token`)).body;
    // ...exchanged for a one-time stream ticket (AUD-033: no tokens in stream URLs)
    const ticket = (await (await fetch(`${base}/api/tv/${room.id}/stream-ticket`, { method: 'POST', headers: { 'X-Preview-Token': pv.token } })).json()) as { ticket: string };
    const resp = await fetch(`${base}/api/tv/${room.id}/stream?ticket=${encodeURIComponent(ticket.ticket)}`, { signal: ctrl.signal });
    assert.equal(resp.status, 200);
    const reader = resp.body!.getReader();
    const dec = new TextDecoder();
    let buf = '';
    const waitFor = async (needle: string, ms = 8000) => {
      const end = Date.now() + ms;
      while (Date.now() < end) {
        const { value, done } = await Promise.race([
          reader.read(),
          new Promise<{ value: undefined; done: boolean }>((r) => setTimeout(() => r({ value: undefined, done: false }), 250)),
        ]);
        if (value) buf += dec.decode(value);
        if (buf.includes(needle)) return true;
        if (done) break;
      }
      return false;
    };
    assert.ok(await waitFor('"resolvedMode":"vacant"'), 'initial snapshot');
    const g = (await api('POST', '/api/admin/guests', { propertyId: p.id, firstName: 'LiveSSEGuest' })).body;
    const res = (await api('POST', '/api/admin/reservations', { roomId: room.id, guestId: g.id, checkInDate: isoDay(0), checkOutDate: isoDay(1) })).body;
    await api('POST', `/api/admin/reservations/${res.id}/checkin`);
    const got = await waitFor('LiveSSEGuest');
    ctrl.abort();
    assert.ok(got, 'SSE update with new guest not received');
  });

  it('AUD-020: QR payload escaping follows the WIFI: URI scheme AND security type is configurable', () => {
    assert.equal(formatWifiQrString('My;Net', 'a\\b"c', undefined), 'WIFI:T:WPA;S:My\\;Net;P:a\\\\b\\"c;;');
    // Directive: "Generate valid Wi-Fi QR codes from the configured network credentials AND SECURITY TYPE".
    // formatWifiQrString(ssid, password) has no security-type/hidden parameter; WEP networks encode as WPA.
    assert.ok(formatWifiQrString.length >= 3, 'formatWifiQrString cannot express WEP / hidden networks (AUD-020)');
  });

  it('AUD-021: after the checkout DEADLINE passes, the departed guest must no longer be displayed', () => {
    // Property timezone Africa/Lagos (UTC+1). Checkout today 11:00 AM; evaluate at 23:00 local the same day.
    const prop = db.addProperty({ name: 'Deadline Prop', type: 'hotel' });
    const room = db.addRoom(prop.id, 'D1', '1')!;
    db.updateRoomStay(room.id, {
      guestName: 'StayedPastDeadline',
      checkIn: '2026-12-10',
      checkOut: '2026-12-12',
      checkoutTime: '11:00 AM',
      status: 'active',
      modeOverride: 'auto',
      occasion: { enabled: false, type: 'birthday', headline: '', message: '' },
    });
    const mode = db.resolveRoomMode(db.getRoomById(room.id)!, prop, new Date('2026-12-12T22:00:00Z'));
    // Scheduler only purges when daysPastCheckout >= 1 (next calendar day); resolveRoomMode keeps 'checkout'.
    assert.notEqual(mode, 'checkout', `12 hours after the 11:00 deadline the TV still shows "${mode}" with the guest name`);
  });

  it('AUD-022: stays with a manual mode override must still be auto-purged after checkout', async () => {
    const { runMaintenanceCycle } = await import('../../server/scheduler.js');
    const prop = db.addProperty({ name: 'Purge Prop', type: 'hotel' });
    const room = db.addRoom(prop.id, 'P1', '1')!;
    db.updateRoomStay(room.id, {
      guestName: 'NeverPurged',
      checkIn: isoDay(-6),
      checkOut: isoDay(-4),
      checkoutTime: '11:00 AM',
      status: 'active',
      modeOverride: 'welcome',
      occasion: { enabled: false, type: 'birthday', headline: '', message: '' },
    });
    await runMaintenanceCycle(async () => {}, 'audit');
    assert.equal(db.getRoomById(room.id)!.stay, null, 'Guest PII retained 4 days after checkout because modeOverride != auto');
  });

  it('RESTART-1: device token and reservations survive a full process restart (DB reopen)', () => {
    const prop = db.addProperty({ name: 'Restart Prop', type: 'hotel' });
    const room = db.addRoom(prop.id, 'R1', '1')!;
    db.registerDeviceSession({ propertyId: prop.id, roomId: room.id, roomName: 'R1', platform: 'mini-pc', rawToken: 'raw-restart-token' });
    db.resetDbConnection();
    db.getDb();
    assert.equal(db.isDeviceSessionActive('raw-restart-token', room.id), true);
    assert.ok(db.getRoomById(room.id));
  });

  it('AUD-023: NODE_ENV=production clean boot must not create a login with a public default password', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hotel-tv-prod-'));
    const script = `
      process.env.DB_PATH=${JSON.stringify(path.join(dir, 'p.db'))};
      process.env.UPLOADS_DIR=${JSON.stringify(path.join(dir, 'u'))};
      const db = await import(${JSON.stringify(path.resolve('server/db.ts'))});
      const auth = await import(${JSON.stringify(path.resolve('server/auth.ts'))});
      db.getDb();
      const u = db.findUserByEmail('admin@smarthoteltv.com');
      console.log(JSON.stringify({ props: db.listProperties().length, admin123: !!u && auth.verifyPassword('admin123', u.passwordHash) }));
    `;
    const r = spawnSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', script], {
      env: { ...process.env, NODE_ENV: 'production', DEFAULT_ADMIN_PASSWORD: '', JWT_SECRET: '3f9a1c7e5b2d8f604a1e9c3b7d5f2a8e6c4b0d9f1e3a5c7b' },
      encoding: 'utf-8',
      cwd: process.cwd(),
    });
    fs.rmSync(dir, { recursive: true, force: true });
    const line = r.stdout.trim().split('\n').pop() || '{}';
    const out = JSON.parse(line);
    assert.equal(out.props, 0, 'production boot seeded properties');
    assert.equal(out.admin123, false, 'Production boot created super admin admin@smarthoteltv.com / admin123 (also pre-filled on the login page)');
  });

  it('AUD-023b: production refuses a published default admin password and a placeholder JWT secret', () => {
    const run = (env: Record<string, string>) => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hotel-tv-prod-'));
      const script = `
        process.env.DB_PATH=${JSON.stringify(path.join(dir, 'p.db'))};
        process.env.UPLOADS_DIR=${JSON.stringify(path.join(dir, 'u'))};
        const db = await import(${JSON.stringify(path.resolve('server/db.ts'))});
        db.getDb();
        console.log('BOOTED');
      `;
      const r = spawnSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', script], {
        env: { ...process.env, NODE_ENV: 'production', ...env },
        encoding: 'utf-8',
        cwd: process.cwd(),
      });
      fs.rmSync(dir, { recursive: true, force: true });
      return r;
    };
    const strongJwt = '3f9a1c7e5b2d8f604a1e9c3b7d5f2a8e6c4b0d9f1e3a5c7b';
    const weakAdmin = run({ JWT_SECRET: strongJwt, DEFAULT_ADMIN_PASSWORD: 'ChangeMeNow123!' });
    assert.notEqual(weakAdmin.status, 0, 'booted with the password committed in render.yaml');
    assert.ok(!weakAdmin.stdout.includes('BOOTED'));
    const placeholderJwt = run({ JWT_SECRET: 'change-me-to-a-32-char-production-secret', DEFAULT_ADMIN_PASSWORD: 'a-strong-unique-passphrase' });
    assert.notEqual(placeholderJwt.status, 0, 'booted with the docker-compose placeholder JWT secret');
    const ok = run({ JWT_SECRET: strongJwt, DEFAULT_ADMIN_PASSWORD: 'a-strong-unique-passphrase' });
    assert.equal(ok.status, 0, ok.stderr);
    assert.ok(ok.stdout.includes('BOOTED'));
  });
});

void spawn; // keep import for future e2e process tests
