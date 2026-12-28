/**
 * Smart TV compatibility checks (2026-12-13):
 *  - TVCOMPAT-REMOTE-KEYS: the TV screen obeys the keys Samsung Tizen and LG webOS remotes send:
 *    Back as keyCode 10009 (XF86Back) and 461 (GoBack / unnamed), and old-style arrow names
 *    (`Down`). Sent as real DOM key events with those codes; no physical TV is involved.
 *  - VIDEO-HERO-CLEAR-OF-TEXT: on the welcome, birthday and checkout screens the picture never runs
 *    behind the headline (REQ-043). Before the 2026-12-13 fix the dev placeholder pictures ran behind
 *    the headline and cards. Since the 2026-12-28 layout (DEC-049) the picture is a panel to the right
 *    of the text, so the check is that the picture and the headline's box do not overlap sideways.
 *  - TVCOMPAT-CHECK-PAGE: /tv-check.html loads with no script errors, reports this Chromium as
 *    supported, and reports "looks wrong" when the CSS features Tailwind 4 needs are missing
 *    (simulated by hiding CSS.supports and @layer before the page runs).
 *
 * Run: BASE=http://localhost:3211 OUT=<dir> node tests/e2e/tv-compat-e2e.mjs   (seeded dev server)
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const BASE = process.env.BASE || 'http://localhost:3211';
const OUT = process.env.OUT || path.resolve('tv-compat-shots');
fs.mkdirSync(OUT, { recursive: true });
const ADMIN_EMAIL = process.env.E2E_ADMIN_EMAIL || 'dev-admin@demo.local';
const ADMIN_PASSWORD = process.env.E2E_ADMIN_PASSWORD || 'dev-admin-pass-123';
const DEVICE_TOKEN_PREFIX = 'smart_hotel_tv_device_token_';
const PROP = process.env.E2E_PROPERTY_ID || 'prop-dev-apartments';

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
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : {} };
}

/** Dispatch a keydown the way a TV browser would: a given key name (or none) and keyCode. */
async function remote(page, key, keyCode) {
  await page.evaluate(
    ([k, c]) => {
      const ev = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true });
      Object.defineProperty(ev, 'keyCode', { get: () => c });
      Object.defineProperty(ev, 'which', { get: () => c });
      // A real key press starts at the focused element and bubbles up to document and window.
      (document.activeElement || document.body).dispatchEvent(ev);
    },
    [key, keyCode]
  );
  await page.waitForTimeout(250);
}
const guideOpen = (page) => page.locator('[role="dialog"][aria-label="Guest Guide"]').isVisible();

const admin = (await api('POST', '/api/auth/login', null, { email: ADMIN_EMAIL, password: ADMIN_PASSWORD })).body.token;
if (!admin) throw new Error('admin login failed');

const browser = await chromium.launch();
try {
  // ---------- TVCOMPAT-REMOTE-KEYS ----------
  {
    const room = (await api('GET', '/api/state', admin)).body.rooms.find((r) => r.propertyId === PROP);
    const init = await api('POST', '/api/pairing/init');
    const claim = await api('POST', '/api/admin/pairing/claim', admin, { code: init.body.code, roomId: room.id });
    const deviceToken = claim.body.session.deviceToken;
    const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
    await ctx.addInitScript(([k, v]) => localStorage.setItem(k, v), [`${DEVICE_TOKEN_PREFIX}${room.id}`, deviceToken]);
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto(`${BASE}/tv/${room.id}`, { waitUntil: 'networkidle' });
    await page.waitForTimeout(800);

    const steps = [];
    // Tizen: arrow down opens the guide, Back (10009, XF86Back) closes it.
    await remote(page, 'ArrowDown', 40);
    steps.push({ step: 'open with ArrowDown/40', open: await guideOpen(page) });
    await remote(page, 'XF86Back', 10009);
    steps.push({ step: 'Tizen Back XF86Back/10009', open: await guideOpen(page) });
    // Old WebKit arrow name, then webOS Back as GoBack/461.
    await remote(page, 'Down', 40);
    steps.push({ step: 'open with Down/40', open: await guideOpen(page) });
    await page.screenshot({ path: path.join(OUT, 'tvcompat-guide-open.png') });
    await remote(page, 'GoBack', 461);
    steps.push({ step: 'webOS Back GoBack/461', open: await guideOpen(page) });
    // webOS builds that give Back no name at all: only keyCode 461.
    await remote(page, 'Unidentified', 40);
    steps.push({ step: 'open with Unidentified/40', open: await guideOpen(page) });
    await remote(page, 'Unidentified', 461);
    steps.push({ step: 'webOS Back Unidentified/461', open: await guideOpen(page) });
    await page.screenshot({ path: path.join(OUT, 'tvcompat-guide-closed.png') });

    const expected = [true, false, true, false, true, false];
    const pass = steps.every((s, i) => s.open === expected[i]) && errors.length === 0;
    record('TVCOMPAT-REMOTE-KEYS', pass, { steps, errors });
    await ctx.close();
  }

  // ---------- VIDEO-HERO-CLEAR-OF-TEXT ----------
  {
    // Dev seed: room 1 welcome, room 2 birthday. The checkout screen is room 1 with a staff screen
    // override, so the check does not depend on the time of day (room 3's real checkout-day screen
    // ends at 11:00 Lagos time).
    const shots = [
      { roomId: 'mini-duplex-1', name: 'welcome' },
      { roomId: 'mini-duplex-2', name: 'birthday' },
      { roomId: 'mini-duplex-1', name: 'checkout', override: 'checkout' },
    ];
    const detail = [];
    for (const { roomId, name, override } of shots) {
      if (override) {
        const o = await api('POST', '/api/admin/overrides', admin, { roomId, mode: override, reason: 'tv-compat e2e' });
        if (o.status !== 201) throw new Error(`override ${o.status}`);
      }
      const init = await api('POST', '/api/pairing/init');
      const claim = await api('POST', '/api/admin/pairing/claim', admin, { code: init.body.code, roomId });
      const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
      await ctx.addInitScript(([k, v]) => localStorage.setItem(k, v), [`${DEVICE_TOKEN_PREFIX}${roomId}`, claim.body.session.deviceToken]);
      const page = await ctx.newPage();
      await page.goto(`${BASE}/tv/${roomId}`, { waitUntil: 'networkidle' });
      await page.waitForTimeout(1500);
      const m = await page.evaluate(() => {
        const hero = document.querySelector('[data-testid="tv-hero"]')?.getBoundingClientRect();
        const h1 = document.querySelector('h1');
        const r = h1?.getBoundingClientRect();
        return {
          heroLeft: hero ? Math.round(hero.left) : null,
          heroRight: hero ? Math.round(hero.right) : null,
          textLeft: r ? Math.round(r.left) : null,
          textRight: r ? Math.round(r.right) : null,
          headline: h1?.textContent?.trim(),
        };
      });
      await page.screenshot({ path: path.join(OUT, `video-compare-${name}.png`) });
      detail.push({ screen: name, ...m, clear: m.heroLeft !== null && m.textLeft !== null && (m.heroRight <= m.textLeft || m.heroLeft >= m.textRight) });
      await ctx.close();
      if (override) await api('DELETE', `/api/admin/overrides/${roomId}`, admin);
    }
    record('VIDEO-HERO-CLEAR-OF-TEXT', detail.every((d) => d.clear), detail);
  }

  // ---------- TVCOMPAT-CHECK-PAGE ----------
  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    const res = await page.goto(`${BASE}/tv-check.html`, { waitUntil: 'load' });
    const modern = await page.evaluate(() => window.__tvCheck);
    const verdictModern = await page.locator('#verdict').getAttribute('class');
    await remote(page, 'XF86Back', 10009);
    const keysText = await page.locator('#keys').innerText();
    await page.screenshot({ path: path.join(OUT, 'tvcompat-check-modern.png') });
    await ctx.close();

    // The same page on a browser without the CSS Tailwind 4 needs (Chromium < 111 class).
    const oldCtx = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
    await oldCtx.addInitScript(() => {
      const realSupports = CSS.supports.bind(CSS);
      CSS.supports = (p, v) => (/oklch|color-mix/.test(String(v)) ? false : realSupports(p, v));
      // Drop @layer blocks before they reach the style engine, as a pre-@layer browser would.
      const realAppend = Node.prototype.appendChild;
      Node.prototype.appendChild = function (child) {
        if (child && child.nodeType === 3 && /@layer\s+\w+\s*\{/.test(child.data)) child = document.createTextNode('');
        return realAppend.call(this, child);
      };
    });
    const oldPage = await oldCtx.newPage();
    const oldErrors = [];
    oldPage.on('pageerror', (e) => oldErrors.push(String(e)));
    await oldPage.goto(`${BASE}/tv-check.html`, { waitUntil: 'load' });
    const old = await oldPage.evaluate(() => window.__tvCheck);
    const verdictOld = await oldPage.locator('#verdict').getAttribute('class');
    await oldPage.screenshot({ path: path.join(OUT, 'tvcompat-check-old-css.png') });
    await oldCtx.close();

    const pass =
      res.status() === 200 &&
      errors.length === 0 &&
      oldErrors.length === 0 &&
      verdictModern === 'ok' &&
      modern.missingNeeded.length === 0 &&
      modern.missingStyle.length === 0 &&
      /^TVCHECK1 Chromium\d+ /.test(modern.code) &&
      keysText.includes('10009') &&
      verdictOld === 'warn' &&
      old.missingNeeded.length === 0 &&
      ['CSS @layer', 'CSS oklch() colours', 'CSS color-mix()'].every((n) => old.missingStyle.includes(n));
    record('TVCOMPAT-CHECK-PAGE', pass, {
      status: res.status(),
      modern: { verdict: verdictModern, engine: modern.engine, code: modern.code },
      keysShown: keysText,
      simulatedOld: { verdict: verdictOld, missingStyle: old.missingStyle },
      errors: [...errors, ...oldErrors],
    });
  }
} finally {
  await browser.close();
}

const failed = results.filter((r) => !r.pass);
fs.writeFileSync(path.join(OUT, 'tv-compat-results.json'), JSON.stringify(results, null, 2));
console.log(`tv-compat: ${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
