/**
 * REQ-020 / DEC-031 — guest personal data is erased at checkout and on cancellation of the
 * guest's last booking; a start-up clean-up erases guests whose stays ended earlier (owner decision 2026-12-12,
 * closing AUD-042). After the last stay of a guest ends, the profile name, email, phone and
 * photo, the reservation welcome note and greeting name, the guest's name in service
 * requests and in audit details are erased; reservation dates/rooms and the action trail
 * remain, pointing at the guest id only. A guest with another open booking keeps the profile.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import type { Server } from 'node:http';
import { after, before, describe, it } from 'node:test';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hotel-tv-erase-'));
process.env.DB_PATH = path.join(tmpDir, 'erase.db');
process.env.UPLOADS_DIR = path.join(tmpDir, 'uploads');
process.env.JWT_SECRET = 'erase-test-jwt-secret-0123456789abcdef0123';
process.env.DEFAULT_ADMIN_PASSWORD = 'erase-bootstrap-admin-pass';
delete process.env.PMS_WEBHOOK_SECRET;

const { createApp } = await import('../server/index.js');
const db = await import('../server/db.js');

type Json = Record<string, any>;
let server: Server;
let base = '';
let token = '';
let prop: Json;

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

const today = new Date().toISOString().slice(0, 10);
const plusDays = (n: number) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);

async function room(name: string, num: string) {
  const r = await api('POST', '/api/admin/rooms', { token, body: { propertyId: prop.id, name, roomNumber: num } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body;
}
async function guest(firstName: string, lastName: string, email: string, phone: string) {
  const r = await api('POST', '/api/admin/guests', { token, body: { propertyId: prop.id, firstName, lastName, email, phone } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body;
}
async function reserve(roomId: string, guestId: string, checkInDate: string, checkOutDate: string, note?: string) {
  const r = await api('POST', '/api/admin/reservations', {
    token,
    body: { roomId, guestId, checkInDate, checkOutDate, customWelcomeNote: note },
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body.reservation ?? r.body;
}
const PII = ['Chiamaka', 'Okonkwo', 'chiamaka@example.test', '+2348000000001'];

describe('REQ-020: guest personal data erased at checkout (DEC-031)', () => {
  before(async () => {
    const { app } = createApp();
    server = app.listen(0);
    await new Promise((r) => server.once('listening', r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    token = (await api('POST', '/api/auth/login', { body: { email: 'admin@smarthoteltv.com', password: 'erase-bootstrap-admin-pass' } })).body.token;
    prop = (await api('POST', '/api/admin/properties', { token, body: { name: 'Erase Test', type: 'hotel' } })).body;
  });

  after(async () => {
    server.closeAllConnections?.();
    await new Promise((r) => server.close(r));
    db.resetDbConnection();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('ERASE-a: checkout erases profile, notes, request names and audit names; keeps the stay record', async () => {
    const rm = await room('Suite Erase', '301');
    const other = await room('Suite Other', '302');
    const g = await guest('Chiamaka', 'Okonkwo', 'chiamaka@example.test', '+2348000000001');
    const res = await reserve(rm.id, g.id, today, plusDays(2), 'Welcome back Chiamaka Okonkwo!');
    const ci = await api('POST', `/api/admin/reservations/${res.id}/checkin`, { token });
    assert.equal(ci.status, 200, JSON.stringify(ci.body));
    db.createServiceRequest({ roomId: rm.id, type: 'housekeeping', title: 'Towels for Chiamaka', notes: 'Call Chiamaka on +2348000000001' });
    // An unrelated audit line in another room that happens to share the name must not change.
    db.logAudit({ actor: 'test', action: 'NOTE', roomId: other.id, propertyId: prop.id, details: 'Chiamaka (different guest)' });

    const before = JSON.stringify((await api('GET', '/api/admin/audit', { token })).body);
    assert.ok(before.includes('Checked in Chiamaka'), 'name is shown during the stay');

    const co = await api('POST', `/api/admin/reservations/${res.id}/checkout`, { token });
    assert.equal(co.status, 200, JSON.stringify(co.body));

    const gAfter = db.getGuestById(g.id)!;
    assert.equal(gAfter.firstName, 'Erased guest');
    assert.equal(gAfter.lastName, '');
    assert.equal(gAfter.email, undefined);
    assert.equal(gAfter.phone, undefined);
    assert.equal(gAfter.photoAssetId, undefined);

    const raw = db.getDb().prepare('SELECT * FROM reservations WHERE id = ?').get(res.id) as Json;
    assert.equal(raw.status, 'checked_out');
    assert.equal(raw.custom_welcome_note, null);
    assert.equal(raw.greeting_name, null);
    assert.equal(raw.room_id, rm.id, 'stay record kept');
    assert.equal(raw.check_in_date, today);

    const reqs = db.getDb().prepare('SELECT * FROM service_requests WHERE room_id = ?').all(rm.id) as Json[];
    assert.equal(reqs.length, 1);
    assert.equal(reqs[0].guest_name, 'Erased guest');

    const roomRows = db.getDb().prepare('SELECT action, details FROM audit_logs WHERE room_id = ?').all(rm.id) as Json[];
    assert.ok(roomRows.some((r) => r.action === 'CHECK_IN'), 'action trail kept');
    assert.ok(roomRows.some((r) => r.action === 'CHECKOUT_PURGE'), 'checkout audited');
    const erase = db.getDb().prepare(`SELECT details FROM audit_logs WHERE action = 'ERASE_GUEST_DATA'`).all() as Json[];
    assert.equal(erase.length, 1);

    // Nothing that names the guest is left anywhere for this guest's room or profile.
    const dump = JSON.stringify([
      db.getDb().prepare('SELECT * FROM guests WHERE id = ?').all(g.id),
      db.getDb().prepare('SELECT * FROM reservations WHERE guest_id = ?').all(g.id),
      reqs,
      roomRows,
      (await api('GET', `/api/admin/reservations`, { token })).body,
      (await api('GET', `/api/admin/guests`, { token })).body,
      (await api('GET', `/api/admin/requests`, { token })).body,
      db.getDb().prepare('SELECT * FROM rooms WHERE id = ?').all(rm.id),
    ]);
    for (const p of PII) assert.ok(!dump.includes(p), `"${p}" still stored`);
    assert.ok(dump.includes(`guest ${g.id}`), 'audit lines point at the guest id');

    // An erased profile cannot be booked again (staff register the guest anew).
    const rebook = await api('POST', '/api/admin/reservations', { token, body: { roomId: rm.id, guestId: g.id, checkInDate: plusDays(60), checkOutDate: plusDays(61) } });
    assert.equal(rebook.status, 400, JSON.stringify(rebook.body));

    const otherRow = db.getDb().prepare('SELECT details FROM audit_logs WHERE room_id = ? AND action = ?').get(other.id, 'NOTE') as Json;
    assert.equal(otherRow.details, 'Chiamaka (different guest)', 'other rooms are untouched');
  });

  it('ERASE-b: a guest with another upcoming booking keeps the profile until the last stay ends', async () => {
    const rm = await room('Suite Return', '303');
    const g = await guest('Tunde', 'Bakare', 'tunde@example.test', '+2348000000002');
    const first = await reserve(rm.id, g.id, today, plusDays(1));
    const second = await reserve(rm.id, g.id, plusDays(5), plusDays(7));
    assert.equal((await api('POST', `/api/admin/reservations/${first.id}/checkin`, { token })).status, 200);
    assert.equal((await api('POST', `/api/admin/reservations/${first.id}/checkout`, { token })).status, 200);
    assert.equal(db.getGuestById(g.id)!.firstName, 'Tunde', 'profile kept for the upcoming stay');
    assert.equal(db.getGuestById(g.id)!.email, 'tunde@example.test');

    // Later the second stay is checked out early (from "created") via the room-less path.
    db.getDb().prepare(`UPDATE reservations SET check_in_date = ?, check_out_date = ? WHERE id = ?`).run(today, plusDays(1), second.id);
    assert.equal((await api('POST', `/api/admin/reservations/${second.id}/checkin`, { token })).status, 200);
    assert.equal((await api('POST', `/api/admin/rooms/${rm.id}/checkout`, { token })).status, 200);
    const gAfter = db.getGuestById(g.id)!;
    assert.equal(gAfter.firstName, 'Erased guest');
    assert.equal(gAfter.email, undefined);
    const rows = JSON.stringify(db.getDb().prepare('SELECT details FROM audit_logs WHERE room_id = ?').all(rm.id));
    assert.ok(!rows.includes('Tunde') && !rows.includes('Bakare'), rows);
  });

  it('ERASE-c: the deadline scheduler path erases too (checkoutAndPurgeRoom)', async () => {
    const rm = await room('Suite Sched', '304');
    const g = await guest('Ngozi', 'Eze', 'ngozi@example.test', '+2348000000003');
    const res = await reserve(rm.id, g.id, today, plusDays(1));
    assert.equal((await api('POST', `/api/admin/reservations/${res.id}/checkin`, { token })).status, 200);
    db.checkoutAndPurgeRoom(rm.id, 'scheduler:checkout-deadline');
    assert.equal(db.getGuestById(g.id)!.firstName, 'Erased guest');
    assert.equal(db.getGuestById(g.id)!.phone, undefined);
  });

  it('ERASE-d: cancelling the only booking of a guest erases them; a guest with another booking keeps the profile', async () => {
    const rm = await room('Suite Cancel', '305');
    const g = await guest('Bisola', 'Adeyemi', 'bisola@example.test', '+2348000000004');
    const res = await reserve(rm.id, g.id, plusDays(3), plusDays(5), 'Dear Bisola');
    const h = await guest('Kunle', 'Ade', 'kunle@example.test', '+2348000000005');
    const h1 = await reserve(rm.id, h.id, plusDays(10), plusDays(11));
    await reserve(rm.id, h.id, plusDays(20), plusDays(21));

    assert.equal((await api('POST', `/api/admin/reservations/${res.id}/cancel`, { token })).status, 200);
    const gAfter = db.getGuestById(g.id)!;
    assert.equal(gAfter.firstName, 'Erased guest');
    assert.equal(gAfter.email, undefined);
    assert.equal(gAfter.phone, undefined);
    const raw = db.getDb().prepare('SELECT status, custom_welcome_note FROM reservations WHERE id = ?').get(res.id) as Json;
    assert.equal(raw.status, 'cancelled');
    assert.equal(raw.custom_welcome_note, null);
    const erase = db.getDb().prepare(`SELECT details FROM audit_logs WHERE action = 'ERASE_GUEST_DATA' AND details LIKE ?`).get(`%${g.id}%`) as Json;
    assert.match(erase.details, /after cancellation/);

    assert.equal((await api('POST', `/api/admin/reservations/${h1.id}/cancel`, { token })).status, 200);
    assert.equal(db.getGuestById(h.id)!.firstName, 'Kunle', 'another booking is still open');
  });

  it('ERASE-e: start-up clean-up erases guests whose stays ended earlier; leaves open and unbooked profiles; idempotent', async () => {
    const rm = await room('Suite Legacy', '306');
    // Simulate data from before erase-at-checkout: a checked-out and a cancelled booking with PII left behind.
    const past = await guest('Emeka', 'Obi', 'emeka@example.test', '+2348000000006');
    const pastRes = await reserve(rm.id, past.id, plusDays(30), plusDays(31), 'Welcome Emeka');
    db.getDb().prepare(`UPDATE reservations SET status = 'checked_out' WHERE id = ?`).run(pastRes.id);
    db.logAudit({ actor: 'legacy', action: 'CHECK_IN', roomId: rm.id, propertyId: prop.id, details: 'Checked in Emeka (old)' });
    const cancelled = await guest('Funmi', 'Lawal', 'funmi@example.test', '+2348000000007');
    const cRes = await reserve(rm.id, cancelled.id, plusDays(40), plusDays(41));
    db.getDb().prepare(`UPDATE reservations SET status = 'cancelled' WHERE id = ?`).run(cRes.id);
    const upcoming = await guest('Sade', 'Bello', 'sade@example.test', '+2348000000008');
    await reserve(rm.id, upcoming.id, plusDays(50), plusDays(51));
    const unbooked = await guest('Yemi', 'Alade', 'yemi@example.test', '+2348000000009');

    assert.equal(db.erasePastGuests(), 2);
    for (const id of [past.id, cancelled.id]) {
      const g = db.getGuestById(id)!;
      assert.equal(g.firstName, 'Erased guest');
      assert.equal(g.email, undefined);
      assert.equal(g.phone, undefined);
    }
    assert.equal((db.getDb().prepare('SELECT custom_welcome_note FROM reservations WHERE id = ?').get(pastRes.id) as Json).custom_welcome_note, null);
    const rows = JSON.stringify(db.getDb().prepare('SELECT details FROM audit_logs WHERE room_id = ?').all(rm.id));
    assert.ok(!rows.includes('Emeka') && !rows.includes('Funmi'), rows);
    assert.equal(db.getGuestById(upcoming.id)!.email, 'sade@example.test', 'open booking keeps the profile');
    assert.equal(db.getGuestById(unbooked.id)!.email, 'yemi@example.test', 'profiles without bookings are left alone');
    assert.equal(db.erasePastGuests(), 0, 'second run erases nothing');
  });
});
