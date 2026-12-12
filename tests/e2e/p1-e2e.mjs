/**
 * Browser E2E for the P1 lifecycle fixes (Playwright + Chromium, 1920×1080 TV / 1600×1000 admin).
 * Prereqs as tests/e2e/audit-e2e.mjs: server on BASE with a seed:dev database, built SPA,
 * `jsqr` + `pngjs` resolvable.
 * Run: BASE=http://localhost:3201 OUT=<dir> node tests/e2e/p1-e2e.mjs
 *
 * All timing checks use the real clock (no fake timers):
 *  P1-TV-INACTIVITY-SETTING   guide auto-returns after the property's configured 15 s (item 12)
 *  P1-TV-WIFI-QR-SECURITY     QR on screen decodes to WEP + hidden network (item 13, AUD-020)
 *  P1-TV-OCCASION-LIVE-SWITCH connected TV switches to an occasion created while it is on screen, at its start,
 *                             without reload (item 11). The server-side push AT the boundary is verified in isolation
 *                             by tests/p1_lifecycle.test.ts P1-11b (real clock).
 *  P1-TV-OFFLINE-TIMELINE     offline TV (network cut) still switches at the occasion start (item 11, AUD-024)
 *  P1-ADMIN-SCHEDULE-UI       display schedule created in the dashboard takes effect on the room (item 14)
 *  P1-ADMIN-EXTEND-UI         "Extend" in the reservations table updates the live stay (item 9)
 *  P1-ADMIN-ROOM-RENAME-UI    room renamed in the room editor (item 14)
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const jsQR = require('jsqr');
const { PNG } = require('pngjs');

const BASE = process.env.BASE || 'http://localhost:3201';
const OUT = process.env.OUT || path.resolve('p1-shots');
fs.mkdirSync(OUT, { recursive: true });
const PROP = process.env.E2E_PROPERTY_ID || 'prop-dev-apartments';
const ADMIN_EMAIL = process.env.E2E_ADMIN_EMAIL || 'dev-admin@demo.local';
const ADMIN_PASSWORD = process.env.E2E_ADMIN_PASSWORD || 'dev-admin-pass-123';
const DEVICE_TOKEN_PREFIX = 'smart_hotel_tv_device_token_';
const TZ = 'Africa/Lagos';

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

const localDate = (offsetDays = 0) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(
    new Date(Date.now() + offsetDays * 864e5)
  );

const login = await api('POST', '/api/auth/login', null, { email: ADMIN_EMAIL, password: ADMIN_PASSWORD });
if (login.status !== 200) throw new Error(`admin login failed (${login.status})`);
const admin = login.body.token;

const runId = Date.now().toString(36).slice(-4);
let seq = 0;
async function roomWithGuest(guestName, extra = {}) {
  seq += 1;
  const room = await api('POST', '/api/admin/rooms', admin, { propertyId: PROP, name: `P1 E2E ${seq}`, roomNumber: `E2E-${runId}-${seq}` });
  if (room.status !== 201) throw new Error(JSON.stringify(room.body));
  if (Object.keys(extra).length) await api('PUT', `/api/admin/rooms/${room.body.id}/integrations`, admin, extra);
  const stay = await api('PUT', `/api/admin/rooms/${room.body.id}/stay`, admin, {
    guestName,
    checkIn: localDate(0),
    checkOut: localDate(2),
    checkoutTime: '11:00 AM',
    status: 'active',
    modeOverride: 'auto',
  });
  if (stay.status !== 200) throw new Error(JSON.stringify(stay.body));
  return room.body;
}

const browser = await chromium.launch();
async function tvPage(roomId) {
  const init = await api('POST', '/api/pairing/init');
  const claim = await api('POST', '/api/admin/pairing/claim', admin, { code: init.body.code, roomId });
  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
  await ctx.addInitScript(([k, v]) => {
    if (!localStorage.getItem(k)) localStorage.setItem(k, v);
  }, [`${DEVICE_TOKEN_PREFIX}${roomId}`, claim.body.session.deviceToken]);
  const page = await ctx.newPage();
  await page.goto(`${BASE}/tv/${roomId}`);
  await page.waitForSelector('h1', { timeout: 15000 });
  await page.waitForTimeout(1000);
  return { ctx, page };
}

async function waitForH1(page, re, timeoutMs) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const h1 = (await page.textContent('h1').catch(() => '')) || '';
    if (re.test(h1)) return { ok: true, h1, ms: Date.now() - start };
    await page.waitForTimeout(250);
  }
  return { ok: false, h1: (await page.textContent('h1').catch(() => '')) || '', ms: Date.now() - start };
}

try {
  // ---------- Item 12: configurable inactivity auto-return (real clock) ----------
  {
    const prevProp = (await api('GET', '/api/state', admin)).body.properties.find((p) => p.id === PROP);
    await api('PUT', `/api/admin/properties/${PROP}`, admin, { guideInactivitySeconds: 15 });
    const room = await roomWithGuest('Idle');
    const { ctx, page } = await tvPage(room.id);
    await page.keyboard.press('ArrowDown');
    const dialog = page.locator('[role="dialog"], [aria-modal="true"]').first();
    const openedAt = Date.now();
    const openNow = await dialog.isVisible().catch(() => false);
    await page.waitForTimeout(8000);
    const openAt8 = await dialog.isVisible().catch(() => false);
    await page.screenshot({ path: `${OUT}/p1-01-guide-open-8s.png` });
    let closedAfter = null;
    while (Date.now() - openedAt < 25000) {
      if (!(await dialog.isVisible().catch(() => false))) {
        closedAfter = Date.now() - openedAt;
        break;
      }
      await page.waitForTimeout(250);
    }
    await page.screenshot({ path: `${OUT}/p1-02-guide-auto-closed.png` });
    record(
      'P1-TV-INACTIVITY-SETTING',
      openNow && openAt8 && closedAfter !== null && closedAfter >= 14000 && closedAfter <= 17500,
      `opened=${openNow} stillOpenAt8s=${openAt8} closedAfterMs=${closedAfter} (setting 15 s)`
    );
    await ctx.close();
    await api('PUT', `/api/admin/properties/${PROP}`, admin, { guideInactivitySeconds: prevProp.guideInactivitySeconds || 120 });
  }

  // ---------- Item 13: Wi-Fi QR with security type + hidden ----------
  {
    const room = await roomWithGuest('Wepper', {
      wifiSsidOverride: `P1-WEP-${runId}`,
      wifiPasswordOverride: 'abcde',
      wifiSecurityOverride: 'WEP',
      wifiHiddenOverride: true,
    });
    const { ctx, page } = await tvPage(room.id);
    const card = page.locator('text=Connect to Wi-Fi').locator('xpath=ancestor::div[contains(@class,"rounded-2xl")][1]');
    const shot = await card.locator('div.bg-white').first().screenshot();
    const png = PNG.sync.read(shot);
    const decoded = jsQR(new Uint8ClampedArray(png.data), png.width, png.height)?.data ?? null;
    const expected = `WIFI:T:WEP;S:P1-WEP-${runId};P:abcde;H:true;;`;
    const label = await page.textContent('[data-testid="wifi-security"]');
    await page.screenshot({ path: `${OUT}/p1-03-wifi-wep-hidden.png` });
    record('P1-TV-WIFI-QR-SECURITY', decoded === expected && label === 'WEP', `decoded=${JSON.stringify(decoded)} expected=${JSON.stringify(expected)} label=${label}`);
    await ctx.close();
  }

  // ---------- Item 11: live push at the occasion start (connected TV) ----------
  {
    const room = await roomWithGuest('Livepush');
    const { ctx, page } = await tvPage(room.id);
    const before = await page.textContent('h1');
    // The occasion is created while the TV is on screen: the TV learns about it only through the
    // live SSE update sent on creation, then switches at the start instant.
    const startsAt = Date.now() + 12000;
    const occ = await api('POST', '/api/admin/occasions', admin, {
      roomId: room.id,
      type: 'birthday',
      headline: 'Happy Birthday, Livepush',
      message: 'Scheduled live',
      activeFrom: new Date(startsAt).toISOString(),
    });
    const stillWelcome = await page.textContent('h1');
    const res = await waitForH1(page, /Happy Birthday, Livepush/, 22000);
    const switchLag = res.ok ? Date.now() - startsAt : null;
    await page.screenshot({ path: `${OUT}/p1-04-occasion-live-push.png` });
    const serverMode = (await api('GET', `/api/tv/${room.id}`, admin)).body.resolvedMode;
    record(
      'P1-TV-OCCASION-LIVE-SWITCH',
      occ.status === 201 && /^Welcome/.test(before) && /^Welcome/.test(stillWelcome) && res.ok && switchLag !== null &&
        switchLag >= -250 && switchLag < 3000 && serverMode === 'occasion',
      `before="${before}" afterCreate="${stillWelcome}" switched=${res.ok} h1="${res.h1}" lagAfterStartMs≈${switchLag} server=${serverMode}`
    );
    await ctx.close();
  }

  // ---------- Item 11: offline TV follows the timeline ----------
  {
    const room = await roomWithGuest('Offline');
    const startsAt = Date.now() + 20000;
    await api('POST', '/api/admin/occasions', admin, {
      roomId: room.id,
      type: 'anniversary',
      headline: 'Happy Anniversary, Offline',
      message: 'Shown without network',
      activeFrom: new Date(startsAt).toISOString(),
    });
    const { ctx, page } = await tvPage(room.id);
    const before = await page.textContent('h1');
    await ctx.setOffline(true);
    await page.waitForTimeout(1500);
    const res = await waitForH1(page, /Happy Anniversary, Offline/, startsAt - Date.now() + 6000);
    const switchLag = res.ok ? Date.now() - startsAt : null;
    await page.screenshot({ path: `${OUT}/p1-05-offline-timeline-switch.png` });
    record(
      'P1-TV-OFFLINE-TIMELINE',
      /^Welcome/.test(before) && res.ok && switchLag !== null && switchLag < 3000,
      `before="${before}" offline switch=${res.ok} h1="${res.h1}" lagAfterStartMs≈${switchLag}`
    );
    await ctx.close();
  }

  // ---------- Admin UI ----------
  const actx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const page = await actx.newPage();
  const uiErrors = [];
  page.on('pageerror', (e) => uiErrors.push(String(e)));
  page.on('dialog', (d) => d.accept());
  await page.goto(`${BASE}/admin`);
  await page.fill('input[type=email]', ADMIN_EMAIL);
  await page.fill('input[type=password]', ADMIN_PASSWORD);
  await page.click('button[type=submit]');
  await page.waitForSelector('text=Templates & Overrides', { timeout: 15000 });

  // Item 14: schedule created from the dashboard
  {
    const room = await roomWithGuest('Scheduleui');
    await page.reload();
    await page.click('text=Templates & Overrides');
    const panel = page.locator('[data-testid="schedules-panel"]');
    await panel.waitFor({ timeout: 10000 });
    await panel.locator('input[placeholder^="Label"]').fill(`UI maintenance ${runId}`);
    await panel.locator('select[aria-label="Room"]').selectOption(room.id);
    await panel.locator('select[aria-label="Screen mode"]').selectOption('maintenance');
    await panel.locator('button', { hasText: 'Add' }).click();
    await panel.locator(`text=UI maintenance ${runId}`).waitFor({ timeout: 8000 });
    await page.screenshot({ path: `${OUT}/p1-06-admin-schedule-created.png` });
    const mode = (await api('GET', `/api/tv/${room.id}`, admin)).body.resolvedMode;
    const sched = (await api('GET', '/api/admin/schedules', admin)).body.schedules.find((s) => s.label === `UI maintenance ${runId}`);
    record('P1-ADMIN-SCHEDULE-UI', mode === 'maintenance' && !!sched, `room mode=${mode} schedule=${JSON.stringify(sched && { start: sched.startAt, end: sched.endAt })}`);
    if (sched) await api('DELETE', `/api/admin/schedules/${sched.id}`, admin);
  }

  // Item 9: extend from the reservations table
  {
    const room = await roomWithGuest('Extendui');
    const resId = (await api('GET', '/api/state', admin)).body.rooms.find((r) => r.id === room.id).stay.reservationId;
    await page.reload();
    await page.click('text=Guests & Reservations');
    const row = page.locator('tr', { hasText: 'Extendui' }).first();
    await row.locator('button', { hasText: 'Extend' }).click();
    const edit = page.locator(`[data-testid="res-edit-${resId}"]`);
    await edit.locator('input[aria-label="Checkout date"]').fill(localDate(4));
    await row.locator('button', { hasText: 'Save' }).click();
    await page.waitForTimeout(1500);
    await page.screenshot({ path: `${OUT}/p1-07-admin-extend-stay.png` });
    const stay = (await api('GET', '/api/state', admin)).body.rooms.find((r) => r.id === room.id).stay;
    record('P1-ADMIN-EXTEND-UI', stay.checkOut === localDate(4) && stay.reservationId === resId, `stay.checkOut=${stay.checkOut} expected=${localDate(4)} sameReservation=${stay.reservationId === resId}`);
  }

  // Item 14: rename a room in the room editor
  {
    seq += 1;
    const r = await api('POST', '/api/admin/rooms', admin, { propertyId: PROP, name: `Rename Me ${runId}`, roomNumber: `RN-${runId}` });
    await page.reload();
    await page.click('text=Rooms & Stays');
    const card = page.locator('div.rounded-2xl', { hasText: `Rename Me ${runId}` }).filter({ has: page.locator('button', { hasText: 'Stay / Occasion' }) }).last();
    await card.locator('button', { hasText: 'Stay / Occasion' }).click();
    const details = page.locator('[data-testid="room-details"]');
    await details.waitFor({ timeout: 8000 });
    await details.locator('[data-testid="room-name-input"]').fill(`Renamed ${runId}`);
    await details.locator('button', { hasText: 'Save details' }).click();
    await page.waitForTimeout(1200);
    await page.screenshot({ path: `${OUT}/p1-08-admin-room-renamed.png` });
    const after = (await api('GET', '/api/state', admin)).body.rooms.find((x) => x.id === r.body.id);
    record('P1-ADMIN-ROOM-RENAME-UI', after?.name === `Renamed ${runId}` && uiErrors.length === 0, `name=${after?.name} pageErrors=${JSON.stringify(uiErrors)}`);
  }
  await actx.close();
} catch (err) {
  record('P1-E2E-HARNESS', false, String(err && err.stack ? err.stack : err));
} finally {
  await browser.close();
}

fs.writeFileSync(path.join(OUT, 'p1-e2e-results.json'), JSON.stringify(results, null, 2));
process.exit(results.every((r) => r.pass) ? 0 : 1);
