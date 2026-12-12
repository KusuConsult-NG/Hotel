/**
 * Independent QA audit — browser E2E at 1920×1080 (Playwright + Chromium).
 *
 * Prereqs: server running against a dev-seeded DB, e.g.
 *   DB_PATH=/tmp/x/hotel.db npx tsx server/seed-dev.ts
 *   npm run build && DB_PATH=/tmp/x/hotel.db PORT=3201 npx tsx server/index.ts
 * Then: BASE=http://localhost:3201 OUT=/tmp/x/shots node tests/e2e/audit-e2e.mjs
 * Requires `jsqr` and `pngjs` resolvable (npm i -D jsqr pngjs, or NODE_PATH).
 *
 * Prints one JSON line per check: { id, pass, detail }. Exit code 1 if any check fails.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const jsQR = require('jsqr');
const { PNG } = require('pngjs');

const BASE = process.env.BASE || 'http://localhost:3201';
const OUT = process.env.OUT || path.resolve('audit-shots');
fs.mkdirSync(OUT, { recursive: true });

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

function decodeQr(pngBuf) {
  const png = PNG.sync.read(pngBuf);
  const r = jsQR(new Uint8ClampedArray(png.data), png.width, png.height);
  return r ? r.data : null;
}

const browser = await chromium.launch();
const ctxOpts = { viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 };

async function tvPage(roomId, { wake = false, clock } = {}) {
  const ctx = await browser.newContext(ctxOpts);
  const page = await ctx.newPage();
  const errors = [];
  const failedReq = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('requestfailed', (r) => failedReq.push(r.url()));
  if (clock) await page.clock.install({ time: clock });
  await page.goto(`${BASE}/tv/${roomId}${wake ? '?wake=1' : ''}`);
  await page.waitForSelector('h1', { timeout: 15000 });
  await page.waitForTimeout(1200);
  return { ctx, page, errors, failedReq };
}

async function layoutCheck(page) {
  return page.evaluate(() => {
    const de = document.documentElement;
    const overflow = de.scrollWidth > window.innerWidth || de.scrollHeight > window.innerHeight;
    const clipped = [];
    for (const el of document.querySelectorAll('span,p,h1,h2,h3')) {
      if (el.children.length === 0 && el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflow !== 'visible') {
        clipped.push(el.textContent.trim().slice(0, 40));
      }
    }
    const imgs = [...document.images].map((i) => ({ src: i.src.slice(0, 90), ok: i.complete && i.naturalWidth > 0 }));
    return { overflow, clipped, imgs };
  });
}

// ---------- Admin login (API) ----------
const admin = (await api('POST', '/api/auth/login', null, { email: 'admin@smarthoteltv.com', password: 'admin123' })).body.token;

// ---------- 1. Welcome screen ----------
{
  const { ctx, page, errors, failedReq } = await tvPage('mini-duplex-1');
  await page.screenshot({ path: `${OUT}/01-welcome-1920x1080.png` });
  const h1 = await page.textContent('h1');
  const body = await page.textContent('body');
  record('TV-WELCOME-RENDER', /^Welcome, \S+/.test(h1), `h1="${h1}"`);
  const tvJson = (await api('GET', '/api/tv/mini-duplex-1')).body;
  const s = tvJson.room.stay;
  const nights = Math.round((Date.parse(s.checkOut) - Date.parse(s.checkIn)) / 864e5);
  record('TV-NIGHTS', body.includes(`${nights} night`), `expected "${nights} night(s)" for ${s.checkIn}→${s.checkOut}`);
  // Wi-Fi QR decode
  const qrSvg = page.locator('svg').filter({ has: page.locator('path') }).nth(0);
  const card = page.locator('text=Connect to Wi-Fi').locator('xpath=ancestor::div[contains(@class,"rounded-2xl")][1]');
  const qrBox = card.locator('div.bg-white').first();
  const decoded = decodeQr(await qrBox.screenshot());
  const expected = `WIFI:T:WPA;S:${tvJson.effectiveWifi.ssid};P:${tvJson.effectiveWifi.password};;`;
  record('TV-WIFI-QR-DECODE', decoded === expected, `decoded=${JSON.stringify(decoded)} expected=${JSON.stringify(expected)}`);
  void qrSvg;
  // Weather provenance (api.met.no is blocked from this sandbox => server fallback)
  const weatherTxt = await page.locator('text=MET Norway').count();
  record('TV-WEATHER-PROVENANCE', weatherTxt === 0 || /stale|offline|unavailable|estimate/i.test(body), `card shows "MET Norway" attribution=${weatherTxt > 0} while api.met.no unreachable; temp shown=${tvJson.weather.currentTemp}° (fabricated by getFallbackWeather)`);
  const lc = await layoutCheck(page);
  record('TV-WELCOME-LAYOUT', !lc.overflow && lc.clipped.length === 0, JSON.stringify({ overflow: lc.overflow, clipped: lc.clipped }));
  record('TV-WELCOME-IMAGES', lc.imgs.every((i) => i.ok), JSON.stringify(lc.imgs));
  record('TV-WELCOME-CONSOLE', errors.length === 0, `errors=${JSON.stringify(errors.slice(0, 3))} failedRequests=${failedReq.length}`);

  // ---------- 2. D-pad guest guide ----------
  await page.keyboard.press('ArrowDown');
  await page.waitForTimeout(400);
  const opened = await page.locator('[role=dialog]').isVisible();
  const focusedTab1 = await page.locator('[role=dialog] button.ring-2').first().textContent();
  await page.keyboard.press('ArrowRight');
  await page.waitForTimeout(200);
  const focusedTab2 = await page.locator('[role=dialog] button.ring-2').first().textContent();
  await page.keyboard.press('ArrowDown');
  await page.waitForTimeout(200);
  const itemFocused = await page.locator('[role=dialog] .ring-2').count();
  await page.screenshot({ path: `${OUT}/02-guest-guide-dpad-focus.png` });
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
  const closed = !(await page.locator('[role=dialog]').isVisible().catch(() => false));
  record('TV-DPAD-GUIDE', opened && focusedTab1 !== focusedTab2 && itemFocused > 0 && closed,
    JSON.stringify({ opened, focusedTab1, focusedTab2, itemFocused, closedOnEscape: closed }));

  // Back key (Android WebView sends Backspace? — Escape & Backspace handled)
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Backspace');
  await page.waitForTimeout(300);
  record('TV-BACK-KEY', !(await page.locator('[role=dialog]').isVisible().catch(() => false)), 'Backspace closes guide');
  await ctx.close();
}

// ---------- 3. Inactivity auto-return ----------
// Clock is stepped 1 s at a time with a real yield in between so React can re-render on each
// clock tick, exactly as on a real TV (Playwright fastForward() would fire all due timers in one jump).
{
  const { ctx, page } = await tvPage('mini-duplex-1', { clock: new Date() });
  await page.keyboard.press('ArrowDown');
  await page.waitForTimeout(300);
  const openedBefore = await page.locator('[role=dialog]').isVisible();
  for (let i = 0; i < 130; i++) {
    await page.clock.runFor(1000);
    await page.waitForTimeout(15);
  }
  const stillOpen = await page.locator('[role=dialog]').isVisible().catch(() => false);
  record('TV-INACTIVITY-AUTORETURN', openedBefore && !stillOpen, `guide still open after 130 s of no input = ${stillOpen}`);
  await ctx.close();
}

// ---------- 4. Birthday / occasion, checkout, hotel suite ----------
for (const [id, file, re] of [
  ['mini-duplex-2', '03-birthday-1920x1080.png', /Happy Birthday/i],
  ['mini-duplex-3', '04-checkout-1920x1080.png', /Checkout today by/i],
  ['exec-suite-402', '05-hotel-suite-1920x1080.png', /./],
]) {
  const { ctx, page, errors } = await tvPage(id);
  await page.screenshot({ path: `${OUT}/${file}` });
  const h1 = await page.textContent('h1');
  const lc = await layoutCheck(page);
  record(`TV-RENDER-${id}`, re.test(h1) && !lc.overflow, `h1="${h1}" overflow=${lc.overflow} clipped=${JSON.stringify(lc.clipped)} imgs=${JSON.stringify(lc.imgs)} errors=${errors.length}`);
  await ctx.close();
}

// ---------- 5. Vacant, maintenance, pairing ----------
{
  const props = (await api('GET', '/api/state', admin)).body.properties;
  const room = (await api('POST', '/api/admin/rooms', admin, { propertyId: props[0].id, name: 'Audit Vacant', roomNumber: 'A-900' })).body;
  let { ctx, page } = await tvPage(room.id);
  await page.screenshot({ path: `${OUT}/06-vacant-1920x1080.png` });
  const h1 = await page.textContent('h1');
  record('TV-VACANT', /^Welcome to /.test(h1) && !(await page.locator('text=Your stay').count()), `h1="${h1}"`);
  await api('POST', `/api/admin/rooms/${room.id}/maintenance`, admin, { enabled: true });
  await page.waitForTimeout(1500); // live SSE update, no reload
  await page.screenshot({ path: `${OUT}/07-maintenance-live-1920x1080.png` });
  record('TV-MAINTENANCE-LIVE-SSE', (await page.locator('text=Display Under Maintenance').count()) > 0, 'maintenance toggled from admin API; TV updated without reload');
  await api('POST', `/api/admin/rooms/${room.id}/maintenance`, admin, { enabled: false });
  await ctx.close();

  // Pairing
  ctx = await browser.newContext(ctxOpts);
  page = await ctx.newPage();
  await page.goto(`${BASE}/pair`);
  await page.waitForFunction(() => /[A-Z0-9]{3}-[A-Z0-9]{3}/.test(document.body.innerText), null, { timeout: 10000 });
  const code = (await page.textContent('body')).match(/[A-HJ-NP-Z2-9]{3}-[A-HJ-NP-Z2-9]{3}/)[0];
  await page.screenshot({ path: `${OUT}/08-pairing-1920x1080.png` });
  const claim = await api('POST', '/api/admin/pairing/claim', admin, { code, roomId: room.id });
  await page.waitForURL(new RegExp(`/tv/${room.id}`), { timeout: 10000 }).catch(() => {});
  const navigated = page.url().includes(`/tv/${room.id}`);
  const storedTok = await page.evaluate((rid) => localStorage.getItem(Object.keys(localStorage).find((k) => k.includes(rid) && !k.includes('cache')) || ''), room.id);
  record('TV-PAIRING-FLOW', claim.status === 200 && navigated && Boolean(storedTok), JSON.stringify({ code, claim: claim.status, navigated, tokenStored: Boolean(storedTok) }));
  // Revocation pushes TV back to /pair
  await page.waitForTimeout(1500);
  await api('POST', `/api/admin/devices/${claim.body.device.id}/revoke`, admin);
  await page.waitForURL(/\/pair/, { timeout: 8000 }).catch(() => {});
  record('TV-REVOKE-RETURNS-TO-PAIR', page.url().includes('/pair'), `url=${page.url()}`);
  await ctx.close();
}

// ---------- 6. Offline behaviour ----------
{
  const tvJson = (await api('GET', '/api/tv/mini-duplex-1')).body;
  const checkOut = tvJson.room.stay.checkOut; // YYYY-MM-DD
  const guest = tvJson.room.stay.guestName;
  // (a) cache while online
  const ctx = await browser.newContext(ctxOpts);
  const page = await ctx.newPage();
  await page.goto(`${BASE}/tv/mini-duplex-1`);
  await page.waitForSelector('h1');
  await page.waitForTimeout(1500);
  await ctx.route('**/api/**', (r) => r.abort());

  // (b) offline, day AFTER checkout date -> must hide PII
  const p2 = await ctx.newPage();
  await p2.clock.install({ time: new Date(`${checkOut}T15:00:00Z`).getTime() + 864e5 });
  await p2.goto(`${BASE}/tv/mini-duplex-1`).catch(() => {});
  await p2.waitForSelector('h1', { timeout: 10000 }).catch(() => {});
  await p2.waitForTimeout(2500);
  const bodyB = await p2.textContent('body').catch(() => '');
  await p2.screenshot({ path: `${OUT}/09-offline-after-checkout.png` });
  record('TV-OFFLINE-EXPIRED-SUPPRESS', !bodyB.includes(guest), `offline cached TV next day after ${checkOut}: guest "${guest}" visible=${bodyB.includes(guest)}`);

  // (c) offline, checkout DAY after deadline: client never recomputes mode, cached "welcome" stays
  const p3 = await ctx.newPage();
  await p3.clock.install({ time: new Date(`${checkOut}T20:00:00Z`).getTime() });
  await p3.goto(`${BASE}/tv/mini-duplex-1`).catch(() => {});
  await p3.waitForSelector('h1', { timeout: 10000 }).catch(() => {});
  await p3.waitForTimeout(2500);
  const h1c = await p3.textContent('h1').catch(() => '');
  await p3.screenshot({ path: `${OUT}/10-offline-checkout-evening.png` });
  record('TV-OFFLINE-CHECKOUT-TRANSITION', !h1c.startsWith('Welcome, '), `offline at 21:00 on checkout day: h1="${h1c}" (expected checkout screen or PII suppressed)`);
  await ctx.close();
}

// ---------- 7. Admin dashboard walk-through ----------
{
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await page.goto(`${BASE}/admin`);
  const prefilledEmail = await page.inputValue('input[type=email]').catch(() => '');
  const prefilledPw = await page.inputValue('input[type=password]').catch(() => '');
  record('ADMIN-LOGIN-PREFILL', !prefilledPw, `login form pre-filled with ${prefilledEmail} / ${prefilledPw ? '<password present>' : '(empty)'}`);
  await page.screenshot({ path: `${OUT}/11-admin-login.png` });
  await page.click('button[type=submit]');
  await page.waitForTimeout(2000);
  const tabs = ['Guests', 'Templates', 'Requests', 'Fleet', 'Team'];
  const seen = [];
  for (const t of tabs) {
    const b = page.locator('button', { hasText: t }).first();
    if (await b.count()) {
      await b.click();
      await page.waitForTimeout(800);
      seen.push(t);
    }
  }
  await page.screenshot({ path: `${OUT}/12-admin-last-tab.png` });
  record('ADMIN-TABS-NO-ERRORS', errors.length === 0 && seen.length === tabs.length, `tabs visited=${seen.join(',')} errors=${JSON.stringify(errors.slice(0, 3))}`);
  await ctx.close();
}

await browser.close();
fs.writeFileSync(`${OUT}/e2e-results.json`, JSON.stringify(results, null, 2));
const failed = results.filter((r) => !r.pass);
console.log(`\nE2E SUMMARY: ${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
