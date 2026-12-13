/**
 * Backup and restore (production readiness, 2026-12-13): a backup taken while the server is
 * running restores to exactly that moment — data, uploaded media and paired TVs — and the
 * tools refuse damaged backups and never delete the data they replace.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import type { Server } from 'node:http';
import { after, describe, it } from 'node:test';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hotel-tv-backup-'));
const DB = path.join(tmpDir, 'data', 'hotel-tv.db');
const UPLOADS = path.join(tmpDir, 'data', 'uploads');
const BACKUPS = path.join(tmpDir, 'backups');
process.env.DB_PATH = DB;
process.env.UPLOADS_DIR = UPLOADS;
process.env.JWT_SECRET = 'backup-test-jwt-secret-0123456789abcdef0123';
process.env.DEFAULT_ADMIN_PASSWORD = 'backup-bootstrap-admin-pass';
process.env.NODE_ENV = 'test';

const { createApp } = await import('../server/index.js');
const db = await import('../server/db.js');
const { createBackup, verifyBackup, restoreBackup } = await import('../scripts/backup-lib.js');

type Json = Record<string, any>;
let server: Server | null = null;
let base = '';
let token = '';

async function start() {
  const { app } = createApp();
  server = app.listen(0);
  await new Promise((r) => server!.once('listening', r));
  base = `http://127.0.0.1:${(server!.address() as AddressInfo).port}`;
  const login = await fetch(`${base}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'admin@smarthoteltv.com', password: 'backup-bootstrap-admin-pass' }),
  });
  token = ((await login.json()) as Json).token;
}
async function stop() {
  if (!server) return;
  server.closeAllConnections?.();
  await new Promise((r) => server!.close(r));
  server = null;
  db.resetDbConnection();
}
async function api(method: string, url: string, body?: unknown, headers: Record<string, string> = {}) {
  const res = await fetch(`${base}${url}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...headers },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  return { status: res.status, body: (text ? JSON.parse(text) : {}) as Json };
}
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64'
);

after(async () => {
  await stop();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe('backup and restore', () => {
  let backupDir = '';
  const saved: Json = {};

  it('BACKUP-a: a backup taken while the server is writing is complete and consistent', async () => {
    await start();
    const prop = (await api('POST', '/api/admin/properties', { name: 'Backup Hotel', type: 'hotel' })).body;
    const room = (await api('POST', '/api/admin/rooms', { propertyId: prop.id, name: 'Backup Suite', roomNumber: 'B-1' })).body;
    const init = await api('POST', '/api/pairing/init');
    const claim = await api('POST', '/api/admin/pairing/claim', { code: init.body.code, roomId: room.id });
    const form = new FormData();
    form.append('file', new Blob([PNG], { type: 'image/png' }), 'logo.png');
    form.append('category', 'background');
    form.append('propertyId', prop.id);
    const up = (await (await fetch(`${base}/api/admin/upload`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: form })).json()) as Json;
    Object.assign(saved, { propId: prop.id, roomId: room.id, deviceToken: claim.body.session.deviceToken, mediaUrl: up.url });

    // Writes keep going while the backup runs.
    let writing = true;
    let n = 0;
    const writer = (async () => {
      while (writing) {
        n += 1;
        await api('POST', '/api/admin/rooms', { propertyId: prop.id, name: `Busy ${n}`, roomNumber: `W-${n}` });
      }
    })();
    await new Promise((r) => setTimeout(r, 50));
    const result = createBackup({ dbPath: DB, uploadsDir: UPLOADS, backupDir: BACKUPS });
    writing = false;
    await writer;
    backupDir = result.dir;
    saved.roomsInBackup = result.manifest.rowCounts.rooms;

    assert.equal(result.manifest.integrity, 'ok');
    assert.ok(result.manifest.rowCounts.rooms >= 1 && result.manifest.rowCounts.devices >= 1);
    assert.equal(result.manifest.uploadsFiles, 1);
    assert.deepEqual(result.manifest.missingMedia, []);
    assert.equal(verifyBackup(backupDir).dbSha256, result.manifest.dbSha256);
    // Owner-only permissions: backups hold guest data and secrets.
    assert.equal(fs.statSync(backupDir).mode & 0o777, 0o700);
    assert.equal(fs.statSync(path.join(backupDir, 'hotel-tv.db')).mode & 0o777, 0o600);
    assert.ok(!fs.existsSync(`${backupDir}.partial`));
  });

  it('BACKUP-b: restore brings back exactly the backup: data, media and the paired TV', async () => {
    // Changes after the backup: a new room, the original room deleted from disk data.
    await api('POST', '/api/admin/rooms', { propertyId: saved.propId, name: 'After Backup', roomNumber: 'AB-1' });
    await stop();

    assert.throws(() => restoreBackup({ from: backupDir, dbPath: DB, uploadsDir: UPLOADS }), /--force/);
    const { kept } = restoreBackup({ from: backupDir, dbPath: DB, uploadsDir: UPLOADS, force: true });
    assert.ok(kept.some((k) => k.startsWith(`${DB}.pre-restore-`)), 'previous database kept');
    assert.ok(kept.some((k) => k.startsWith(`${UPLOADS}.pre-restore-`)), 'previous uploads kept');

    await start();
    const state = (await api('GET', '/api/state')).body;
    const rooms = state.rooms.filter((r: Json) => r.propertyId === saved.propId);
    assert.equal(state.rooms.length, saved.roomsInBackup);
    assert.ok(rooms.some((r: Json) => r.id === saved.roomId));
    assert.ok(!rooms.some((r: Json) => r.name === 'After Backup'), 'post-backup change is gone');
    const tv = await api('GET', `/api/tv/${saved.roomId}`, undefined, { 'x-device-token': saved.deviceToken });
    assert.equal(tv.status, 200, 'paired TV still authorised');
    const media = await fetch(`${base}${saved.mediaUrl}`);
    assert.equal(media.status, 200);
    assert.ok((media.headers.get('content-type') || '').startsWith('image/'));
  });

  it('BACKUP-c: damaged or incomplete backups are refused before anything is touched', async () => {
    await stop();
    const bad = path.join(tmpDir, 'tampered');
    fs.cpSync(backupDir, bad, { recursive: true });
    fs.chmodSync(path.join(bad, 'hotel-tv.db'), 0o600);
    fs.appendFileSync(path.join(bad, 'hotel-tv.db'), 'x');
    const before = fs.readFileSync(DB);
    assert.throws(() => restoreBackup({ from: bad, dbPath: DB, uploadsDir: UPLOADS, force: true }), /checksum/);
    assert.deepEqual(fs.readFileSync(DB), before, 'live database untouched');

    const noManifest = path.join(tmpDir, 'no-manifest');
    fs.cpSync(backupDir, noManifest, { recursive: true });
    fs.rmSync(path.join(noManifest, 'manifest.json'));
    assert.throws(() => verifyBackup(noManifest), /manifest/);
  });

  it('BACKUP-d: only the newest backups are kept', () => {
    const dir = path.join(tmpDir, 'retention');
    for (let i = 0; i < 4; i += 1) {
      createBackup({ dbPath: DB, uploadsDir: UPLOADS, backupDir: dir, keep: 2, now: new Date(Date.UTC(2026, 0, 1 + i)) });
    }
    assert.deepEqual(fs.readdirSync(dir).sort(), ['backup-20260103T000000Z', 'backup-20260104T000000Z']);
  });
});
