/**
 * P2 robustness & integrity regression tests (remediation plan items 15–19).
 * Boots the real Express app; exercises uploads, device heartbeats, local imagery,
 * token-free URLs, the TV offline cache and the normalized schema / migration 004.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import type { Server } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { after, before, describe, it } from 'node:test';
import sharp from 'sharp';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hotel-tv-p2-'));
process.env.DB_PATH = path.join(tmpDir, 'p2.db');
process.env.UPLOADS_DIR = path.join(tmpDir, 'uploads');
process.env.JWT_SECRET = 'p2-robustness-test-jwt-secret-0123456789abcdef';
process.env.DEFAULT_ADMIN_PASSWORD = 'p2-bootstrap-admin-pass';
delete process.env.PMS_WEBHOOK_SECRET;

const { createApp } = await import('../server/index.js');
const db = await import('../server/db.js');
const scheduler = await import('../server/scheduler.js');
const auth = await import('../server/auth.js');
const clientApi = await import('../src/lib/api.js');
const { localDateInZone } = await import('../server/time.js');

type Json = Record<string, any>;
let server: Server;
let base = '';
let superToken = '';
let deskToken = '';
let otherMgrToken = '';
let prop: Json;
let otherProp: Json;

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
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body.token as string;
}

const isoDay = (offset: number) => localDateInZone(new Date(Date.now() + offset * 86400000), 'Africa/Lagos');

let roomSeq = 0;
async function newRoom(p: Json = prop) {
  roomSeq += 1;
  const r = await api('POST', '/api/admin/rooms', {
    token: superToken,
    body: { propertyId: p.id, name: `P2 Room ${roomSeq}`, roomNumber: `P2-${roomSeq}` },
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body as Json;
}

async function checkedInStay(name: string, p: Json = prop) {
  const room = await newRoom(p);
  const guest = (await api('POST', '/api/admin/guests', { token: superToken, body: { propertyId: p.id, firstName: name } })).body;
  const res = (
    await api('POST', '/api/admin/reservations', {
      token: superToken,
      body: { roomId: room.id, guestId: guest.id, checkInDate: isoDay(0), checkOutDate: isoDay(2) },
    })
  ).body;
  const ci = await api('POST', `/api/admin/reservations/${res.id}/checkin`, { token: superToken });
  assert.equal(ci.status, 200, JSON.stringify(ci.body));
  return { room, guest, res };
}

async function pairDevice(room: Json) {
  const init = await api('POST', '/api/pairing/init');
  const claim = await api('POST', '/api/admin/pairing/claim', {
    token: superToken,
    body: { code: init.body.code, roomId: room.id },
  });
  assert.equal(claim.status, 200, JSON.stringify(claim.body));
  return { token: claim.body.session.deviceToken as string, deviceId: claim.body.device.id as string };
}

async function upload(buf: Buffer, mime: string, fields: Record<string, string>, token = superToken) {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.append(k, v);
  fd.append('file', new Blob([new Uint8Array(buf)], { type: mime }), mime === 'image/jpeg' ? 'x.jpg' : 'x.png');
  const res = await fetch(`${base}/api/admin/upload`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: fd });
  return { status: res.status, body: (await res.json()) as Json };
}

function storedFile(assetId: string): string {
  const asset = db.getMediaAssetById(assetId)!;
  return path.join(process.env.UPLOADS_DIR!, asset.filename);
}

/** Read one SSE event of the given name from a stream response. */
async function readSseEvent(resp: Response, name: string, ms = 5000): Promise<string> {
  const reader = resp.body!.getReader();
  const dec = new TextDecoder();
  let buf = '';
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const { value, done } = await Promise.race([
      reader.read(),
      new Promise<{ value: undefined; done: boolean }>((r) => setTimeout(() => r({ value: undefined, done: false }), 200)),
    ]);
    if (value) buf += dec.decode(value);
    if (buf.includes(`event: ${name}`)) {
      await reader.cancel().catch(() => undefined);
      return buf;
    }
    if (done) break;
  }
  await reader.cancel().catch(() => undefined);
  throw new Error(`no "${name}" event in: ${buf.slice(0, 300)}`);
}

describe('P2 robustness & integrity', () => {
  before(async () => {
    const { app } = createApp();
    server = app.listen(0);
    await new Promise((r) => server.once('listening', r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    superToken = await login('admin@smarthoteltv.com', 'p2-bootstrap-admin-pass');
    prop = (await api('POST', '/api/admin/properties', {
      token: superToken,
      body: { name: 'P2 Apartments', type: 'shortlet', wifiSsid: 'P2Net', wifiPassword: 'p2-wifi-pass' },
    })).body;
    otherProp = (await api('POST', '/api/admin/properties', { token: superToken, body: { name: 'P2 Other', type: 'hotel' } })).body;
    for (const [email, role, p] of [
      ['desk@p2.test', 'receptionist', prop],
      ['other@p2.test', 'manager', otherProp],
    ] as const) {
      const r = await api('POST', '/api/admin/users', {
        token: superToken,
        body: { email, name: email, password: 'p2-password-123', role, propertyId: p.id },
      });
      assert.equal(r.status, 201, JSON.stringify(r.body));
    }
    deskToken = await login('desk@p2.test', 'p2-password-123');
    otherMgrToken = await login('other@p2.test', 'p2-password-123');
  });

  after(async () => {
    server.closeAllConnections?.();
    await new Promise((r) => server.close(r));
    db.resetDbConnection();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  // ---------- Item 15: uploads are re-encoded (AUD-019) ----------

  it('P2-15a: a JPEG with EXIF/GPS is stored re-encoded without metadata; oversized images are scaled down', async () => {
    const room = await newRoom();
    const withExif = await sharp({ create: { width: 3200, height: 1800, channels: 3, background: '#336699' } })
      .jpeg()
      .withExif({ IFD0: { Make: 'P2Camera', Artist: 'Guest Name' }, IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '9/1 53/1 47/1' } })
      .toBuffer();
    assert.ok((await sharp(withExif).metadata()).exif, 'fixture really carries EXIF');
    const up = await upload(withExif, 'image/jpeg', { category: 'occasion_photo', roomId: room.id });
    assert.equal(up.status, 200, JSON.stringify(up.body));
    const file = storedFile(up.body.assetId);
    const meta = await sharp(file).metadata();
    assert.equal(meta.format, 'jpeg');
    assert.equal(meta.exif, undefined, 'EXIF (incl. GPS) stripped');
    assert.ok(!fs.readFileSync(file).includes(Buffer.from('P2Camera')), 'camera / artist strings gone');
    assert.equal(Math.max(meta.width!, meta.height!), 2560, 'longest edge capped at 2560 px');
    assert.equal(db.getMediaAssetById(up.body.assetId)!.mimeType, 'image/jpeg');
  });

  it('P2-15b: a PNG/HTML polyglot keeps only pixels; corrupt or non-image content is rejected', async () => {
    const room = await newRoom();
    const png = await sharp({ create: { width: 8, height: 8, channels: 4, background: '#ff0000' } }).png().toBuffer();
    const payload = Buffer.from('<script>alert("polyglot")</script>');
    const up = await upload(Buffer.concat([png, payload]), 'image/png', { category: 'occasion_photo', roomId: room.id });
    assert.equal(up.status, 200, JSON.stringify(up.body));
    assert.ok(!fs.readFileSync(storedFile(up.body.assetId)).includes(payload), 'trailing payload not stored');
    // Valid signature, broken body: not decodable → refused, nothing left on disk.
    const before = fs.readdirSync(process.env.UPLOADS_DIR!).length;
    const broken = Buffer.concat([png.subarray(0, 40), Buffer.alloc(64, 0x41)]);
    assert.equal((await upload(broken, 'image/png', { category: 'occasion_photo', roomId: room.id })).status, 400);
    assert.equal((await upload(Buffer.from('<html>no</html>'), 'image/png', { category: 'occasion_photo', roomId: room.id })).status, 400);
    assert.equal(fs.readdirSync(process.env.UPLOADS_DIR!).length, before, 'rejected uploads leave no files');
  });

  // ---------- Item 16: device heartbeats (AUD-030) ----------

  it('P2-16a: heartbeats keep a device online; missed heartbeats mark it offline; a new beat brings it back', async () => {
    const room = await newRoom();
    const { token, deviceId } = await pairDevice(room);
    const hb = await api('POST', `/api/tv/${room.id}/heartbeat`, {
      headers: { 'X-Device-Token': token },
      body: { platform: 'mini-pc', appVersion: '9.9.9' },
    });
    assert.equal(hb.status, 200, JSON.stringify(hb.body));
    let dev = db.getDeviceById(deviceId)!;
    assert.equal(dev.status, 'online');
    assert.equal(dev.platform, 'mini-pc');
    assert.equal(dev.appVersion, '9.9.9');
    const lastBeat = Date.parse(dev.lastHeartbeatAt!);

    // Two minutes later (2 missed beats) still online; after three missed beats → offline.
    assert.deepEqual(scheduler.runDeviceSweep(new Date(lastBeat + 2 * 60_000)).map((d) => d.id).filter((id) => id === deviceId), []);
    const offline = scheduler.runDeviceSweep(new Date(lastBeat + 3 * 60_000 + 1000));
    assert.ok(offline.some((d) => d.id === deviceId), 'device reported offline');
    dev = db.getDeviceById(deviceId)!;
    assert.equal(dev.status, 'offline');
    assert.equal(db.getRoomById(room.id)!.deviceInfo?.status, 'offline', 'room card shows the device offline');
    const audit = db.getRecentAuditLogs(20).find((l) => l.action === 'DEVICE_OFFLINE' && l.roomId === room.id);
    assert.ok(audit, 'offline transition audited');

    await api('POST', `/api/tv/${room.id}/heartbeat`, { headers: { 'X-Device-Token': token }, body: {} });
    assert.equal(db.getDeviceById(deviceId)!.status, 'online');
  });

  it('P2-16b: an open TV stream counts as a heartbeat; revoked or foreign tokens cannot beat', async () => {
    const room = await newRoom();
    const other = await newRoom();
    const { token, deviceId } = await pairDevice(room);
    db.getDb().prepare(`UPDATE devices SET status = 'offline', last_heartbeat_at = '2000-01-01T00:00:00.000Z' WHERE id = ?`).run(deviceId);
    const ticket = await api('POST', `/api/tv/${room.id}/stream-ticket`, { headers: { 'X-Device-Token': token } });
    const ctrl = new AbortController();
    const resp = await fetch(`${base}/api/tv/${room.id}/stream?platform=smart-tv&ticket=${ticket.body.ticket}`, { signal: ctrl.signal });
    assert.equal(resp.status, 200);
    await readSseEvent(resp, 'update');
    ctrl.abort();
    const dev = db.getDeviceById(deviceId)!;
    assert.equal(dev.status, 'online', 'stream open → online');
    assert.ok(Date.parse(dev.lastHeartbeatAt!) > Date.parse('2001-01-01'));

    assert.equal((await api('POST', `/api/tv/${other.id}/heartbeat`, { headers: { 'X-Device-Token': token }, body: {} })).status, 401);
    await api('POST', `/api/admin/devices/${deviceId}/revoke`, { token: superToken });
    assert.equal((await api('POST', `/api/tv/${room.id}/heartbeat`, { headers: { 'X-Device-Token': token }, body: {} })).status, 401);
    assert.equal(db.getDeviceById(deviceId)!.status, 'revoked', 'a heartbeat never un-revokes');
  });

  // ---------- Item 17: bundled imagery (AUD-032) ----------

  it('P2-17: default backgrounds are bundled locally, not hot-linked', async () => {
    const p = db.getPropertyById(prop.id)!;
    for (const url of [p.defaultWelcomeImage, p.defaultCheckoutImage]) {
      assert.ok(url.startsWith('/backgrounds/'), url);
      assert.ok(fs.existsSync(path.join(process.cwd(), 'public', url)), `${url} is in public/`);
    }
    const sources = ['server/db.ts', 'server/seed-dev.ts', 'src/components/tv/TvDisplay.tsx'].map((f) => fs.readFileSync(f, 'utf-8'));
    assert.ok(sources.every((src) => !src.includes('images.unsplash.com')), 'no hot-linked CDN images remain');
  });

  // ---------- Item 18: no tokens in URLs; TV cache TTL (AUD-033/034) ----------

  it('P2-18a: TV, guest and media endpoints refuse tokens in query strings and accept headers', async () => {
    const { room } = await checkedInStay('Querytok');
    const { token } = await pairDevice(room);
    assert.equal((await api('GET', `/api/tv/${room.id}?token=${encodeURIComponent(token)}`)).status, 401);
    assert.equal((await api('GET', `/api/tv/${room.id}`, { headers: { 'X-Device-Token': token } })).status, 200);
    const pv = (await api('POST', `/api/admin/rooms/${room.id}/preview-token`, { token: superToken })).body;
    assert.equal((await api('GET', `/api/tv/${room.id}?preview=${encodeURIComponent(pv.token)}`)).status, 401);
    assert.equal((await api('GET', `/api/tv/${room.id}`, { headers: { 'X-Preview-Token': pv.token } })).status, 200);

    const tv = (await api('GET', `/api/tv/${room.id}`, { headers: { 'X-Device-Token': token } })).body;
    const gt = new URL(tv.conciergePath, base).searchParams.get('t')!;
    assert.equal((await api('GET', `/api/guest/${room.id}?t=${gt}`)).status, 401, 'guest token in query refused');
    assert.equal((await api('GET', `/api/guest/${room.id}`, { headers: { 'X-Guest-Token': gt } })).status, 200);

    const up = await upload(await sharp({ create: { width: 4, height: 4, channels: 3, background: '#000' } }).png().toBuffer(), 'image/png', {
      category: 'occasion_photo',
      roomId: room.id,
    });
    const media = `/api/media/${up.body.assetId}`;
    assert.equal((await fetch(`${base}${media}?authToken=${superToken}`)).status, 401, 'admin JWT in query refused');
    assert.equal((await fetch(`${base}${media}?token=${encodeURIComponent(token)}`)).status, 401, 'device token in query refused');
    assert.equal((await fetch(`${base}${media}`, { headers: { Authorization: `Bearer ${superToken}` } })).status, 200);
  });

  it('P2-18b: private media via signed URLs — scoped to one asset, expiring, tamper-proof; admins get them per asset', async () => {
    const room = await newRoom();
    const png = await sharp({ create: { width: 4, height: 4, channels: 3, background: '#123' } }).png().toBuffer();
    const a = (await upload(png, 'image/png', { category: 'occasion_photo', roomId: room.id })).body.assetId;
    const b = (await upload(png, 'image/png', { category: 'occasion_photo', roomId: room.id })).body.assetId;
    const signedA = auth.signMediaUrl(a, 60);
    assert.equal((await fetch(`${base}${signedA}`)).status, 200);
    const sigA = new URL(signedA, base).searchParams;
    assert.equal((await fetch(`${base}/api/media/${b}?exp=${sigA.get('exp')}&sig=${sigA.get('sig')}`)).status, 401, 'not valid for another asset');
    assert.equal((await fetch(`${base}/api/media/${a}?exp=${Number(sigA.get('exp')) + 3600}&sig=${sigA.get('sig')}`)).status, 401, 'expiry cannot be extended');
    const expired = auth.signMediaUrl(a, 1, Date.now() - 10_000);
    assert.equal((await fetch(`${base}${expired}`)).status, 401, 'expired URL refused');

    const signed = await api('GET', `/api/admin/media/${a}/signed-url`, { token: deskToken });
    assert.equal(signed.status, 200);
    assert.ok(!signed.body.url.includes(deskToken), 'no JWT in the URL');
    assert.equal((await fetch(`${base}${signed.body.url}`)).status, 200);
    assert.equal((await api('GET', `/api/admin/media/${a}/signed-url`, { token: otherMgrToken })).status, 404, 'other tenant cannot sign');
  });

  it('P2-18c: streams open only with a single-use, room-bound ticket; admin stream likewise', async () => {
    const room = await newRoom();
    const other = await newRoom();
    const { token } = await pairDevice(room);
    assert.equal((await fetch(`${base}/api/tv/${room.id}/stream?token=${encodeURIComponent(token)}`)).status, 401, 'token in stream URL refused');
    assert.equal((await api('POST', `/api/tv/${room.id}/stream-ticket`)).status, 401, 'ticket needs a credential');
    const t1 = (await api('POST', `/api/tv/${room.id}/stream-ticket`, { headers: { 'X-Device-Token': token } })).body.ticket as string;
    assert.ok(t1 && !t1.includes(token));
    assert.equal((await fetch(`${base}/api/tv/${other.id}/stream?ticket=${t1}`)).status, 401, 'ticket bound to its room (and now spent)');
    const t2 = (await api('POST', `/api/tv/${room.id}/stream-ticket`, { headers: { 'X-Device-Token': token } })).body.ticket as string;
    const ctrl = new AbortController();
    const ok = await fetch(`${base}/api/tv/${room.id}/stream?ticket=${t2}`, { signal: ctrl.signal });
    assert.equal(ok.status, 200);
    ctrl.abort();
    assert.equal((await fetch(`${base}/api/tv/${room.id}/stream?ticket=${t2}`)).status, 401, 'ticket is single-use');

    assert.equal((await fetch(`${base}/api/admin/stream?token=${superToken}`)).status, 401, 'JWT in admin stream URL refused');
    const at = await api('POST', '/api/admin/stream-ticket', { token: superToken });
    assert.equal(at.status, 200);
    const actrl = new AbortController();
    const adminStream = await fetch(`${base}/api/admin/stream?ticket=${at.body.ticket}`, { signal: actrl.signal });
    assert.equal(adminStream.status, 200);
    await readSseEvent(adminStream, 'connected');
    actrl.abort();
  });

  it('P2-18d: the TV offline cache expires — guest data after 24 h or at the checkout deadline, everything after 7 days', () => {
    const store = new Map<string, string>();
    (globalThis as any).localStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    };
    try {
      const t0 = Date.parse('2026-12-12T10:00:00Z');
      const payload = {
        room: { id: 'r1', stay: { guestName: 'Cached Guest' } },
        conciergePath: '/guest/r1?t=secret',
        checkoutDeadline: '2026-12-14T10:00:00.000Z',
        property: { name: 'P' },
      } as any;
      clientApi.setCachedTvPayload('r1', payload, t0);
      assert.equal(clientApi.getCachedTvPayload('r1', t0 + 3600_000)?.room.stay?.guestName, 'Cached Guest', 'fresh cache intact');
      const stale = clientApi.getCachedTvPayload('r1', t0 + 25 * 3600_000)!;
      assert.equal(stale.room.stay, null, 'guest stripped after 24 h');
      assert.equal(stale.conciergePath, null, 'concierge link (stay token) stripped');
      assert.ok(!JSON.stringify([...store.values()]).includes('Cached Guest'), 'stripped copy written back');

      clientApi.setCachedTvPayload('r1', payload, t0);
      assert.equal(clientApi.getCachedTvPayload('r1', Date.parse('2026-12-14T10:00:01Z'))?.room.stay, null, 'stripped at the deadline');

      clientApi.setCachedTvPayload('r1', payload, t0);
      assert.equal(clientApi.getCachedTvPayload('r1', t0 + 8 * 24 * 3600_000), null, 'whole cache gone after 7 days');
      assert.equal(store.size, 0);
    } finally {
      delete (globalThis as any).localStorage;
    }
  });

  // ---------- Item 19: normalized schema (REQ-032) ----------

  it('P2-19a: properties and rooms have no JSON blob; settings round-trip through columns and child tables', async () => {
    const raw = db.getDb();
    for (const table of ['properties', 'rooms']) {
      const cols = (raw.prepare(`PRAGMA table_info(${table})`).all() as Json[]).map((c) => c.name);
      assert.ok(!cols.includes('data_json'), `${table}.data_json dropped`);
    }
    const patch = {
      name: 'P2 Renamed',
      checkoutChecklist: ['Return the key', 'Close the windows'],
      amenities: [{ id: 'am-x', icon: 'gym', title: 'Gym', subtitle: '24 h' }],
      houseRules: [{ id: 'hr-x', icon: 'quiet', label: 'Quiet after 10' }],
      guestGuide: [{ id: 'gg-x', category: 'dining', title: 'Breakfast', description: '7–10 am', highlight: 'Lobby' }],
      wifiSsid: 'P2-Columns',
      wifiSecurity: 'WPA3',
      wifiHidden: true,
      guideInactivitySeconds: 45,
    };
    const put = await api('PUT', `/api/admin/properties/${prop.id}`, { token: superToken, body: patch });
    assert.equal(put.status, 200, JSON.stringify(put.body));
    const row = raw.prepare('SELECT name, guide_inactivity_seconds FROM properties WHERE id = ?').get(prop.id) as Json;
    assert.equal(row.name, 'P2 Renamed');
    assert.equal(row.guide_inactivity_seconds, 45);
    assert.deepEqual(
      (raw.prepare('SELECT label FROM checkout_checklist_items WHERE property_id = ? ORDER BY sort_order').all(prop.id) as Json[]).map((r) => r.label),
      ['Return the key', 'Close the windows']
    );
    const wifi = raw.prepare('SELECT ssid, security_type, hidden FROM wifi_configurations WHERE property_id = ? AND room_id IS NULL').get(prop.id) as Json;
    assert.deepEqual({ ...wifi }, { ssid: 'P2-Columns', security_type: 'WPA3', hidden: 1 });
    const p = db.getPropertyById(prop.id)!;
    assert.deepEqual(p.amenities, patch.amenities);
    assert.deepEqual(p.houseRules, patch.houseRules);
    assert.deepEqual(p.guestGuide, patch.guestGuide);
    assert.deepEqual(p.checkoutChecklist, patch.checkoutChecklist);
    assert.equal(p.wifiSecurity, 'WPA3');
    assert.equal(p.wifiHidden, true);
  });

  it('P2-19b: the live stay is derived from the one checked-in reservation (enforced by the schema)', async () => {
    const { room, res } = await checkedInStay('Derived');
    const raw = db.getDb();
    raw.prepare(`UPDATE reservations SET greeting_name = 'Changed In Table', mode_override = 'checkout' WHERE id = ?`).run(res.id);
    const derived = db.getRoomById(room.id)!.stay!;
    assert.equal(derived.guestName, 'Changed In Table', 'stay reads the reservation row');
    assert.equal(derived.modeOverride, 'checkout');
    assert.equal(derived.reservationId, res.id);
    // A second checked-in reservation for the same room is impossible at the schema level.
    const g2 = (await api('POST', '/api/admin/guests', { token: superToken, body: { propertyId: prop.id, firstName: 'Second' } })).body;
    assert.throws(
      () =>
        raw.prepare(
          `INSERT INTO reservations (id, property_id, room_id, guest_id, check_in_date, check_out_date, status, created_at, updated_at)
           VALUES ('res-dup', ?, ?, ?, ?, ?, 'checked_in', 'x', 'x')`
        ).run(prop.id, room.id, g2.id, isoDay(5), isoDay(6)),
      /UNIQUE/
    );
    // Checkout closes the reservation, so the room has no stay; the greeting name is cleared.
    await api('POST', `/api/admin/reservations/${res.id}/checkout`, { token: superToken });
    assert.equal(db.getRoomById(room.id)!.stay, null);
    assert.equal((raw.prepare('SELECT greeting_name FROM reservations WHERE id = ?').get(res.id) as Json).greeting_name, null);
  });

  it('P2-19c: migration 004 moves a legacy blob database (settings, lists, a stay without reservation, an occasion) into tables', () => {
    const legacyPath = path.join(tmpDir, 'legacy-004.db');
    const raw = new DatabaseSync(legacyPath);
    raw.exec('PRAGMA foreign_keys = ON; CREATE TABLE schema_migrations (version TEXT PRIMARY KEY, applied_at TEXT NOT NULL);');
    for (const f of ['001_initial_schema.sql', '002_integration_secrets.sql', '003_p1_lifecycle.sql']) {
      raw.exec(fs.readFileSync(path.join(process.cwd(), 'db', 'migrations', f), 'utf-8'));
      raw.prepare('INSERT INTO schema_migrations VALUES (?, ?)').run(f, new Date().toISOString());
    }
    const legacyProperty = {
      id: 'prop-old',
      name: 'Old Blob Apartments',
      subtitle: 'SERVICED',
      locationLabel: 'Jos',
      type: 'shortlet',
      logoText: 'OB',
      latitude: 9.9,
      longitude: 8.9,
      timezone: 'Africa/Lagos',
      defaultCheckoutTime: '10:00 AM',
      wifiSsid: 'OldNet',
      wifiPassword: 'old-pass',
      whatsappContact: '+000',
      accentColor: '#112233',
      defaultWelcomeImage: 'https://images.unsplash.com/photo-1618773928121-c32242e63f39?auto=format',
      defaultCheckoutImage: '/custom/checkout.jpg',
      defaultWelcomeNote: 'Hello',
      checkoutChecklist: ['Keys at reception'],
      farewellMessage: 'Bye',
      amenities: [{ id: 'am-1', icon: 'wifi', title: 'Wi-Fi', subtitle: 'Fast' }],
      houseRules: [{ id: 'hr-1', icon: 'no-pets', label: 'No pets' }],
      quietHours: '22–07',
      guestGuide: [{ id: 'gg-1', category: 'room', title: 'DND', description: 'Switch by door' }],
    };
    raw.prepare('INSERT INTO properties (id, slug, data_json, updated_at) VALUES (?, ?, ?, ?)').run('prop-old', 'prop-old', JSON.stringify(legacyProperty), '2026-01-01T00:00:00Z');
    const legacyRoom = {
      id: 'room-old',
      propertyId: 'prop-old',
      name: 'Old Suite',
      roomNumber: '7',
      wifiSsidOverride: 'Suite7Net',
      icalUrl: 'https://example.invalid/cal.ics',
      stay: {
        guestName: 'Legacy Lola',
        guestToken: 'legacy-token',
        checkIn: isoDay(0),
        checkOut: isoDay(2),
        checkoutTime: '10:00 AM',
        status: 'active',
        modeOverride: 'occasion',
        source: 'manual',
        occasion: { enabled: true, type: 'anniversary', headline: 'Happy Anniversary, Lola', message: 'Cheers', imageUrl: '/backgrounds/occasion-celebration.svg' },
      },
      deviceInfo: { platform: 'mini-pc', lastSeenAt: '2026-12-01T00:00:00Z' },
    };
    raw.prepare('INSERT INTO rooms (id, property_id, room_number, status, pms_room_id, data_json, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run('room-old', 'prop-old', '7', 'occupied', 'OB-7', JSON.stringify(legacyRoom), '2026-01-01T00:00:00Z');
    raw.close();

    const prevPath = process.env.DB_PATH;
    try {
      process.env.DB_PATH = legacyPath;
      const migrated = db.getDb();
      assert.ok(migrated.prepare(`SELECT 1 FROM schema_migrations WHERE version = '004_normalize_properties_rooms.sql'`).get());
      const p = db.getPropertyById('prop-old')!;
      assert.equal(p.name, 'Old Blob Apartments');
      assert.equal(p.defaultCheckoutTime, '10:00 AM');
      assert.equal(p.defaultWelcomeImage, '/backgrounds/welcome-suite.svg', 'legacy hot-linked default replaced (AUD-032)');
      assert.equal(p.defaultCheckoutImage, '/custom/checkout.jpg', 'custom image kept');
      assert.deepEqual(p.checkoutChecklist, ['Keys at reception']);
      assert.equal(p.amenities[0].title, 'Wi-Fi');
      assert.equal(p.houseRules[0].label, 'No pets');
      assert.equal(p.guestGuide[0].title, 'DND');
      assert.equal(p.wifiSsid, 'OldNet');
      assert.equal(p.wifiSecurity, 'WPA');
      const r = db.getRoomById('room-old')!;
      assert.equal(r.name, 'Old Suite');
      assert.equal(r.wifiSsidOverride, 'Suite7Net');
      assert.equal(r.icalUrl, 'https://example.invalid/cal.ics');
      assert.ok(r.stay, 'legacy stay survived');
      assert.equal(r.stay!.guestName, 'Legacy Lola');
      assert.equal(r.stay!.guestToken, 'legacy-token');
      assert.equal(r.stay!.modeOverride, 'occasion');
      assert.ok(r.stay!.reservationId, 'stay now backed by a reservation');
      assert.equal(db.getReservationDetails(r.stay!.reservationId!)!.status, 'checked_in');
      assert.equal(r.stay!.occasion.enabled, true);
      assert.equal(r.stay!.occasion.headline, 'Happy Anniversary, Lola');
      assert.equal(r.stay!.occasion.imageUrl, '/backgrounds/occasion-celebration.svg');
    } finally {
      process.env.DB_PATH = prevPath;
      db.getDb();
    }
  });
});
