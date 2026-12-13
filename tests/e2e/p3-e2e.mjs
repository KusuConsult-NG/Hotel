/**
 * P3 browser checks (2026-12-12):
 *  - P3-TV-NO-THIRD-PARTY: the TV page loads only from its own server (fonts are bundled;
 *    no Google Fonts CDN) and the bundled Plus Jakarta Sans face is used.
 *  - P3-TV-WAKE-NOTICE: the wake notice no longer imitates the TV's hardware OSD (AUD-038).
 *  - P3-PAIR-RESTORE: a paired screen that restarts on /pair goes back to its room; after the
 *    device is revoked, /pair shows a new code and the dead token is removed.
 *  - P3-REMOVED-STAFF-SESSION: a receptionist removed while signed in is sent back to the
 *    login form on the next load (their token stops working at once).
 *
 * Run: BASE=http://localhost:3211 OUT=<dir> node tests/e2e/p3-e2e.mjs   (seeded dev server)
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const sharp = require('sharp');

const BASE = process.env.BASE || 'http://localhost:3211';
const OUT = process.env.OUT || path.resolve('p3-shots');
fs.mkdirSync(OUT, { recursive: true });
const ADMIN_EMAIL = process.env.E2E_ADMIN_EMAIL || 'dev-admin@demo.local';
const ADMIN_PASSWORD = process.env.E2E_ADMIN_PASSWORD || 'dev-admin-pass-123';
const DEVICE_TOKEN_PREFIX = 'smart_hotel_tv_device_token_';
const STAFF_PASSWORD = 'p3-staff-pass-123';

const results = [];
function record(id, pass, detail) {
  results.push({ id, pass, detail });
  console.log(JSON.stringify({ id, pass, detail }));
}

async function api(method, url, token, body, extraHeaders = {}) {
  const res = await fetch(`${BASE}${url}`, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...extraHeaders,
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const t = await res.text();
  let parsed = {};
  try {
    parsed = t ? JSON.parse(t) : {};
  } catch {
    parsed = { raw: t.slice(0, 200) };
  }
  return { status: res.status, body: parsed };
}
const must = (r, status, what) => {
  if (r.status !== status) throw new Error(`${what}: ${r.status} ${JSON.stringify(r.body)}`);
  return r.body;
};

const admin = must(await api('POST', '/api/auth/login', null, { email: ADMIN_EMAIL, password: ADMIN_PASSWORD }), 200, 'admin login').token;
const runId = Date.now().toString(36).slice(-4);
const PROP = process.env.E2E_PROPERTY_ID || 'prop-dev-apartments';

async function pair(roomId) {
  const init = await api('POST', '/api/pairing/init');
  const claim = must(await api('POST', '/api/admin/pairing/claim', admin, { code: init.body.code, roomId }), 200, 'pair');
  return claim.session.deviceToken;
}

const browser = await chromium.launch();
try {
  // ---------- P3-TV-NO-THIRD-PARTY + P3-TV-WAKE-NOTICE ----------
  {
    const room = (await api('GET', '/api/state', admin)).body.rooms.find((r) => r.propertyId === PROP);
    const deviceToken = await pair(room.id);
    const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
    await ctx.addInitScript(([k, v]) => localStorage.setItem(k, v), [`${DEVICE_TOKEN_PREFIX}${room.id}`, deviceToken]);
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    const origins = new Set();
    page.on('request', (r) => origins.add(new URL(r.url()).origin));
    await page.goto(`${BASE}/tv/${room.id}`);
    await page.waitForSelector('h1', { timeout: 15000 });
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(1500);
    const fonts = await page.evaluate(() => ({
      jakarta: document.fonts.check('700 32px "Plus Jakarta Sans"'),
      inter: document.fonts.check('400 16px "Inter"'),
      h1Family: getComputedStyle(document.querySelector('h1')).fontFamily,
      loadedFaces: [...document.fonts].filter((f) => f.status === 'loaded').map((f) => `${f.family} ${f.weight}`),
    }));
    const foreign = [...origins].filter((o) => o !== new URL(BASE).origin && !o.startsWith('data:'));
    record(
      'P3-TV-NO-THIRD-PARTY',
      foreign.length === 0 && fonts.jakarta && fonts.loadedFaces.some((f) => f.startsWith('Plus Jakarta Sans')) && errors.length === 0,
      `requestOrigins=${JSON.stringify([...origins])} foreign=${JSON.stringify(foreign)} jakartaReady=${fonts.jakarta} interReady=${fonts.inter} h1Font=${JSON.stringify(fonts.h1Family)} loadedFaces=${JSON.stringify(fonts.loadedFaces)}`
    );

    await page.keyboard.press('k');
    const notice = page.locator('[data-testid="tv-wake-notice"]');
    await notice.waitFor({ timeout: 5000 });
    const text = await notice.innerText();
    await page.screenshot({ path: `${OUT}/p3-01-tv-wake-notice.png` });
    const bodyText = await page.evaluate(() => document.body.innerText);
    record(
      'P3-TV-WAKE-NOTICE',
      /Welcome/.test(text) && !/HDMI|1080P|Key Card/i.test(bodyText) && errors.length === 0,
      `notice=${JSON.stringify(text)} hardwareClaimsOnPage=${/HDMI|1080P|Key Card/i.test(bodyText)}`
    );
    await ctx.close();
  }

  // ---------- P3-REMOVED-STAFF-SESSION ----------
  {
    const email = `desk-p3-${runId}@verify.local`;
    const created = must(
      await api('POST', '/api/admin/users', admin, { email, name: 'P3 Desk', password: STAFF_PASSWORD, role: 'receptionist', propertyId: PROP }),
      201,
      'create receptionist'
    );
    const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
    const page = await ctx.newPage();
    await page.goto(`${BASE}/admin`);
    await page.fill('input[type=email]', email);
    await page.fill('input[type=password]', STAFF_PASSWORD);
    await page.click('button[type=submit]');
    await page.waitForSelector('text=Rooms & Stays', { timeout: 15000 });
    const signedIn = await page.locator('text=Rooms & Stays').isVisible();
    must(await api('DELETE', `/api/admin/users/${created.id}`, admin), 200, 'remove receptionist');
    await page.reload();
    await page.waitForSelector('input[type=email]', { timeout: 15000 }).catch(() => {});
    const backAtLogin = await page.locator('input[type=email]').isVisible().catch(() => false);
    const dashboardGone = !(await page.locator('text=Rooms & Stays').isVisible().catch(() => false));
    await page.screenshot({ path: `${OUT}/p3-02-removed-staff-after-reload.png` });
    record(
      'P3-REMOVED-STAFF-SESSION',
      signedIn && backAtLogin && dashboardGone,
      `signedInBefore=${signedIn} afterRemovalReload: loginForm=${backAtLogin} dashboardHidden=${dashboardGone}`
    );
    await ctx.close();
  }

  // ---------- P3-PAIR-RESTORE: a paired screen that restarts on /pair returns to its room ----------
  {
    const room = must(
      await api('POST', '/api/admin/rooms', admin, { propertyId: PROP, name: `Restore ${runId}`, roomNumber: `RS-${runId}` }),
      201,
      'room'
    );
    const init = await api('POST', '/api/pairing/init');
    const claim = must(await api('POST', '/api/admin/pairing/claim', admin, { code: init.body.code, roomId: room.id }), 200, 'pair');
    const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    // The token is already stored (as after pairing); the screen then restarts on /pair.
    await page.goto(`${BASE}/pair`);
    await page.evaluate(([k, v]) => localStorage.setItem(k, v), [`${DEVICE_TOKEN_PREFIX}${room.id}`, claim.session.deviceToken]);
    await page.goto(`${BASE}/pair`);
    await page.waitForURL(`**/tv/${room.id}`, { timeout: 15000 }).catch(() => {});
    const restored = new URL(page.url()).pathname === `/tv/${room.id}`;
    await page.screenshot({ path: `${OUT}/p3-03-pair-restore.png` });

    // Once the device is revoked, /pair shows a new code and the dead token is removed.
    must(await api('POST', `/api/admin/devices/${claim.device.id}/revoke`, admin), 200, 'revoke');
    await page.goto(`${BASE}/pair`);
    await page.waitForFunction(() => /^[A-Z2-9]{3}-[A-Z2-9]{3}$/.test(document.querySelector('.font-mono')?.textContent?.trim() || ''), null, { timeout: 15000 }).catch(() => {});
    const codeShown = /^[A-Z2-9]{3}-[A-Z2-9]{3}$/.test(((await page.locator('.font-mono').textContent().catch(() => '')) || '').trim());
    const tokenLeft = await page.evaluate((k) => localStorage.getItem(k), `${DEVICE_TOKEN_PREFIX}${room.id}`);
    const onPair = new URL(page.url()).pathname === '/pair';
    record(
      'P3-PAIR-RESTORE',
      restored && onPair && codeShown && tokenLeft === null,
      `restoredToRoom=${restored} afterRevoke: onPair=${onPair} codeShown=${codeShown} tokenRemoved=${tokenLeft === null}`
    );
    await ctx.close();
  }
} catch (err) {
  record('P3-E2E-HARNESS', false, String(err && err.stack ? err.stack : err));
} finally {
  await browser.close();
}

fs.writeFileSync(path.join(OUT, 'p3-e2e-results.json'), JSON.stringify(results, null, 2));
process.exit(results.every((r) => r.pass) ? 0 : 1);
