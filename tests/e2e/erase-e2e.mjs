/**
 * DEC-031 browser/server checks for the two erasure paths added after erase-at-checkout:
 *  - ERASE-STARTUP-CLEANUP: guests whose stays ended before the change (data left in the
 *    database) are erased when the server starts; open and unbooked profiles are kept.
 *  - ERASE-CANCEL-UI: cancelling a guest's only booking from the dashboard erases the guest.
 * This script owns its server (it must seed legacy rows before the server starts).
 *
 * Run: DB_PATH=<seeded db> UPLOADS_DIR=<dir> OUT=<dir> PORT=3231 node tests/e2e/erase-e2e.mjs
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { DatabaseSync } from 'node:sqlite';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const PORT = Number(process.env.PORT || 3231);
const BASE = `http://localhost:${PORT}`;
const OUT = process.env.OUT || path.resolve('erase-shots');
const PROP = process.env.E2E_PROPERTY_ID || 'prop-dev-apartments';
const ADMIN_EMAIL = process.env.E2E_ADMIN_EMAIL || 'dev-admin@demo.local';
const ADMIN_PASSWORD = process.env.E2E_ADMIN_PASSWORD || 'dev-admin-pass-123';
fs.mkdirSync(OUT, { recursive: true });
if (!process.env.DB_PATH) throw new Error('DB_PATH is required');

const results = [];
function record(id, pass, detail) {
  results.push({ id, pass, detail });
  console.log(JSON.stringify({ id, pass, detail }));
}
async function api(method, url, token, body) {
  const res = await fetch(`${BASE}${url}`, {
    method,
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const t = await res.text();
  return { status: res.status, body: t ? JSON.parse(t) : {} };
}
const day = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);

// ---------- legacy rows written straight into the database, server not running ----------
const runId = Date.now().toString(36).slice(-4);
const db = new DatabaseSync(process.env.DB_PATH);
const room = db.prepare('SELECT id FROM rooms WHERE property_id = ? ORDER BY id LIMIT 1').get(PROP);
const now = new Date().toISOString();
const legacy = {
  past: { id: `gst-legacy-past-${runId}`, first: 'Adaeze', last: `Legacy${runId}`, email: `adaeze${runId}@example.test`, phone: '+2348000077001', status: 'checked_out' },
  cancelled: { id: `gst-legacy-cxl-${runId}`, first: 'Obinna', last: `Legacy${runId}`, email: `obinna${runId}@example.test`, phone: '+2348000077002', status: 'cancelled' },
  upcoming: { id: `gst-legacy-up-${runId}`, first: 'Halima', last: `Legacy${runId}`, email: `halima${runId}@example.test`, phone: '+2348000077003', status: 'created' },
};
let offset = 400;
for (const g of Object.values(legacy)) {
  db.prepare(
    `INSERT INTO guests (id, property_id, first_name, last_name, email, phone, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(g.id, PROP, g.first, g.last, g.email, g.phone, now, now);
  db.prepare(
    `INSERT INTO reservations (id, property_id, room_id, guest_id, check_in_date, check_out_date, status, custom_welcome_note, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(`res-${g.id}`, PROP, room.id, g.id, day(offset), day(offset + 1), g.status, `Welcome ${g.first}`, now, now);
  db.prepare('INSERT INTO audit_logs (timestamp, actor, action, room_id, property_id, details) VALUES (?, ?, ?, ?, ?, ?)').run(
    now, 'legacy', 'CHECK_IN', room.id, PROP, `Checked in ${g.first} (legacy row)`
  );
  offset += 5;
}
const unbookedId = `gst-legacy-none-${runId}`;
db.prepare(
  `INSERT INTO guests (id, property_id, first_name, last_name, email, phone, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
).run(unbookedId, PROP, 'Ronke', `Legacy${runId}`, `ronke${runId}@example.test`, null, now, now);
db.close();

// ---------- start the server ----------
let serverOut = '';
const child = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], {
  env: { ...process.env, PORT: String(PORT), NODE_ENV: 'development' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
child.stdout.on('data', (d) => (serverOut += d));
child.stderr.on('data', (d) => (serverOut += d));
const end = Date.now() + 20000;
while (Date.now() < end) {
  try {
    if ((await fetch(`${BASE}/api/health`)).ok) break;
  } catch {
    // not up yet
  }
  await new Promise((r) => setTimeout(r, 300));
}

const browser = await chromium.launch();
try {
  const admin = (await api('POST', '/api/auth/login', null, { email: ADMIN_EMAIL, password: ADMIN_PASSWORD })).body.token;

  // ---------- ERASE-STARTUP-CLEANUP ----------
  {
    const guests = (await api('GET', '/api/admin/guests', admin)).body.guests;
    const byId = (id) => guests.find((g) => g.id === id);
    const erased = (g) => g && g.firstName === 'Erased guest' && !g.lastName && !g.email && !g.phone;
    const logs = (await api('GET', '/api/admin/audit', admin)).body.logs;
    const reservations = (await api('GET', '/api/admin/reservations', admin)).body.reservations;
    const dump = JSON.stringify([logs, reservations, byId(legacy.past.id), byId(legacy.cancelled.id)]);
    const leaked = ['Adaeze', 'Obinna', legacy.past.email, legacy.cancelled.email, legacy.past.phone, legacy.cancelled.phone].filter((v) => dump.includes(v));
    const startupLine = /Erased personal data of (\d+) past guest/.exec(serverOut);
    const pass =
      erased(byId(legacy.past.id)) &&
      erased(byId(legacy.cancelled.id)) &&
      byId(legacy.upcoming.id)?.email === legacy.upcoming.email &&
      byId(unbookedId)?.email === `ronke${runId}@example.test` &&
      leaked.length === 0 &&
      Boolean(startupLine) &&
      logs.filter((l) => l.action === 'ERASE_GUEST_DATA' && /clean-up of past guests/.test(l.details)).length >= 2;
    record(
      'ERASE-STARTUP-CLEANUP',
      pass,
      `startupLog=${JSON.stringify(startupLine?.[0] ?? null)} past=${JSON.stringify(byId(legacy.past.id)?.firstName)} cancelled=${JSON.stringify(byId(legacy.cancelled.id)?.firstName)} upcomingKept=${byId(legacy.upcoming.id)?.email === legacy.upcoming.email} unbookedKept=${byId(unbookedId)?.email === `ronke${runId}@example.test`} leaked=${JSON.stringify(leaked)}`
    );
  }

  // ---------- ERASE-CANCEL-UI ----------
  {
    const g = (await api('POST', '/api/admin/guests', admin, { propertyId: PROP, firstName: 'Zainab', lastName: `Cancel${runId}`, email: `zainab${runId}@example.test`, phone: '+2348000077009' })).body;
    const r = await api('POST', '/api/admin/reservations', admin, { roomId: room.id, guestId: g.id, checkInDate: day(600), checkOutDate: day(602), customWelcomeNote: 'Dear Zainab' });
    if (r.status !== 201) throw new Error(`reservation ${r.status} ${JSON.stringify(r.body)}`);
    const resId = (r.body.reservation ?? r.body).id;

    const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    page.on('dialog', (d) => d.accept());
    await page.goto(`${BASE}/admin`);
    await page.fill('input[type=email]', ADMIN_EMAIL);
    await page.fill('input[type=password]', ADMIN_PASSWORD);
    await page.click('button[type=submit]');
    await page.waitForSelector('text=Rooms & Stays', { timeout: 15000 });
    await page.getByRole('button', { name: 'Guests & Reservations' }).click();
    await page.waitForTimeout(800);
    const row = page.locator('tr', { hasText: `Cancel${runId}` }).first();
    const visibleBefore = await row.isVisible();
    await page.screenshot({ path: `${OUT}/erase-01-before-cancel.png` });
    await row.getByRole('button', { name: /^Cancel$/ }).click();
    await page.waitForTimeout(1500);
    const pageText = await page.evaluate(() => document.body.innerText);
    const bookableOptions = await page.locator('select').nth(1).locator('option').allInnerTexts();
    const erasedBookable = bookableOptions.some((o) => o.includes('Erased guest'));
    await page.screenshot({ path: `${OUT}/erase-02-after-cancel.png` });
    const guest = (await api('GET', '/api/admin/guests', admin)).body.guests.find((x) => x.id === g.id);
    const res = (await api('GET', '/api/admin/reservations', admin)).body.reservations.find((x) => x.id === resId);
    const nameInUi = pageText.includes('Zainab') || pageText.includes(`Cancel${runId}`);
    const pass =
      visibleBefore &&
      res?.status === 'cancelled' &&
      guest?.firstName === 'Erased guest' &&
      !guest?.email &&
      !guest?.phone &&
      !JSON.stringify(res).includes('Zainab') &&
      !nameInUi &&
      !erasedBookable &&
      errors.length === 0;
    record(
      'ERASE-CANCEL-UI',
      pass,
      `rowVisibleBefore=${visibleBefore} reservation=${res?.status} guest=${JSON.stringify(guest?.firstName)} email=${guest?.email ?? null} phone=${guest?.phone ?? null} nameInDashboard=${nameInUi} erasedGuestBookable=${erasedBookable} pageErrors=${JSON.stringify(errors)}`
    );
    await ctx.close();
  }
} catch (err) {
  record('ERASE-E2E-HARNESS', false, String(err && err.stack ? err.stack : err));
} finally {
  await browser.close();
  child.kill('SIGTERM');
}

fs.writeFileSync(path.join(OUT, 'erase-e2e-results.json'), JSON.stringify(results, null, 2));
process.exit(results.every((r) => r.pass) ? 0 : 1);
