/**
 * Browser E2E for the P2 robustness fixes (Playwright + Chromium; TV 1920×1080, admin 1600×1000).
 * Prereqs as tests/e2e/audit-e2e.mjs: server on BASE with a seed:dev database and the built SPA.
 * DB_PATH must point at the server's database (used once to age a heartbeat).
 * Run: BASE=http://localhost:3211 DB_PATH=<db> OUT=<dir> node tests/e2e/p2-e2e.mjs
 *
 *  P2-TV-LOCAL-IMAGES           TV hero image is the bundled /backgrounds/ asset and loads; no third-party image hosts (AUD-032)
 *  P2-TV-HERO-FALLBACK          a broken hero URL shows the gradient fallback, never alt text (AUD-032)
 *  P2-TV-NO-TOKEN-URLS          no TV request URL carries the device token; stream opened with a ticket; heartbeat sent (AUD-033/030)
 *  P2-TV-PORTRAIT-SIGNED        guest portrait on the occasion screen loads through a signed, token-free URL (AUD-033/031)
 *  P2-ADMIN-FLEET-OFFLINE       a device that stops beating is shown OFFLINE in Fleet; a live TV brings it back ONLINE (AUD-030)
 *  P2-ADMIN-GUEST-PROFILE-UI    Guest Profiles panel: photo upload renders, edit saves, delete erases (REQ-024)
 *  P2-ADMIN-NO-TOKEN-URLS       no admin request URL carries the admin JWT; admin stream opened with a ticket (AUD-033)
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { DatabaseSync } from 'node:sqlite';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const sharp = require('sharp');

const BASE = process.env.BASE || 'http://localhost:3211';
const OUT = process.env.OUT || path.resolve('p2-shots');
const DB_PATH = process.env.DB_PATH;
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

async function newRoom(label) {
  seq += 1;
  const room = await api('POST', '/api/admin/rooms', admin, { propertyId: PROP, name: `P2 ${label} ${seq}`, roomNumber: `P2-${runId}-${seq}` });
  if (room.status !== 201) throw new Error(JSON.stringify(room.body));
  return room.body;
}

async function roomWithGuest(guestName) {
  const room = await newRoom('E2E');
  const stay = await api('PUT', `/api/admin/rooms/${room.id}/stay`, admin, {
    guestName,
    checkIn: localDate(0),
    checkOut: localDate(2),
    checkoutTime: '11:00 AM',
    status: 'active',
    modeOverride: 'auto',
  });
  if (stay.status !== 200) throw new Error(JSON.stringify(stay.body));
  return stay.body;
}

async function pair(roomId) {
  const init = await api('POST', '/api/pairing/init');
  const claim = await api('POST', '/api/admin/pairing/claim', admin, { code: init.body.code, roomId });
  if (claim.status !== 200) throw new Error(JSON.stringify(claim.body));
  return { token: claim.body.session.deviceToken, deviceId: claim.body.device.id };
}

const browser = await chromium.launch();
async function tvPage(roomId, deviceToken) {
  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
  await ctx.addInitScript(([k, v]) => {
    if (!localStorage.getItem(k)) localStorage.setItem(k, v);
  }, [`${DEVICE_TOKEN_PREFIX}${roomId}`, deviceToken]);
  const page = await ctx.newPage();
  const requests = [];
  page.on('request', (r) => requests.push({ url: r.url(), method: r.method(), type: r.resourceType() }));
  await page.goto(`${BASE}/tv/${roomId}`);
  await page.waitForSelector('h1', { timeout: 15000 });
  await page.waitForTimeout(1500);
  return { ctx, page, requests };
}

const pngBuffer = await sharp({ create: { width: 64, height: 64, channels: 3, background: '#cc3366' } }).png().toBuffer();

try {
  // ---------- AUD-032: bundled imagery + fallback ----------
  {
    const room = await roomWithGuest('Localimg');
    const { token } = await pair(room.id);
    const { ctx, page, requests } = await tvPage(room.id, token);
    const hero = await page.evaluate(() => {
      const img = document.querySelector('[data-testid="tv-hero-image"]');
      return img ? { src: img.getAttribute('src'), loaded: img.complete && img.naturalWidth > 0 } : null;
    });
    const external = requests.filter((r) => r.type === 'image' && !r.url.startsWith(BASE)).map((r) => r.url);
    // Web fonts still come from fonts.googleapis.com (index.html); not images, tracked separately.
    const externalNonImage = requests.filter((r) => r.type !== 'image' && !r.url.startsWith(BASE)).map((r) => new URL(r.url).host);
    await page.screenshot({ path: `${OUT}/p2-01-tv-local-background.png` });
    record(
      'P2-TV-LOCAL-IMAGES',
      Boolean(hero?.loaded) && String(hero?.src).startsWith('/backgrounds/') && external.length === 0,
      `hero=${JSON.stringify(hero)} externalImageRequests=${JSON.stringify(external)} externalNonImageHosts=${JSON.stringify([...new Set(externalNonImage)])}`
    );

    // Broken hero URL → gradient fallback, no alt text.
    const prev = (await api('GET', '/api/state', admin)).body.properties.find((p) => p.id === PROP);
    await api('PUT', `/api/admin/properties/${PROP}`, admin, { defaultWelcomeImage: '/backgrounds/does-not-exist.svg' });
    await page.waitForTimeout(2500);
    const fb = await page.evaluate(() => ({
      fallback: Boolean(document.querySelector('[data-testid="tv-hero-fallback"]')),
      heroImg: Boolean(document.querySelector('[data-testid="tv-hero-image"]')),
      bodyText: document.body.innerText,
    }));
    await page.screenshot({ path: `${OUT}/p2-02-tv-hero-fallback.png` });
    await api('PUT', `/api/admin/properties/${PROP}`, admin, { defaultWelcomeImage: prev.defaultWelcomeImage });
    record(
      'P2-TV-HERO-FALLBACK',
      fb.fallback && !fb.heroImg && !fb.bodyText.includes('does-not-exist'),
      `fallback=${fb.fallback} heroImgPresent=${fb.heroImg}`
    );

    // AUD-033 / AUD-030 on the TV
    const leaking = requests.filter((r) => r.url.includes(token) || /[?&](token|authToken|preview|t)=/.test(r.url));
    const stream = requests.find((r) => r.url.includes('/stream?'));
    const heartbeat = requests.find((r) => r.url.endsWith('/heartbeat') && r.method === 'POST');
    record(
      'P2-TV-NO-TOKEN-URLS',
      leaking.length === 0 && Boolean(stream && /[?&]ticket=/.test(stream.url)) && Boolean(heartbeat),
      `requests=${requests.length} leaking=${JSON.stringify(leaking.map((r) => r.url))} stream=${stream ? stream.url.replace(/ticket=[^&]+/, 'ticket=…') : 'none'} heartbeat=${Boolean(heartbeat)}`
    );
    await ctx.close();
  }

  // ---------- AUD-033 / AUD-031: portrait through a signed URL ----------
  {
    const room = await roomWithGuest('Portrait');
    const guestId = room.stay.guestId;
    const fd = new FormData();
    fd.append('file', new Blob([pngBuffer], { type: 'image/png' }), 'p.png');
    const up = await fetch(`${BASE}/api/admin/guests/${guestId}/photo`, { method: 'POST', headers: { Authorization: `Bearer ${admin}` }, body: fd });
    if (up.status !== 201) throw new Error(`photo upload ${up.status}`);
    await api('POST', '/api/admin/occasions', admin, { roomId: room.id, type: 'birthday', headline: 'Happy Birthday, Portrait' });
    const { token } = await pair(room.id);
    const { ctx, page, requests } = await tvPage(room.id, token);
    const hero = await page.evaluate(() => {
      const img = document.querySelector('[data-testid="tv-hero-image"]');
      return img ? { src: img.getAttribute('src'), loaded: img.complete && img.naturalWidth > 0 } : null;
    });
    const h1 = await page.textContent('h1');
    await page.screenshot({ path: `${OUT}/p2-03-tv-portrait-signed.png` });
    const src = String(hero?.src || '');
    record(
      'P2-TV-PORTRAIT-SIGNED',
      /Happy Birthday/.test(h1 || '') && Boolean(hero?.loaded) && /^\/api\/media\/[^?]+\?exp=\d+&sig=/.test(src) && !src.includes(token) &&
        !requests.some((r) => r.url.includes(token)),
      `h1=${h1} src=${src.replace(/sig=[^&]+/, 'sig=…')} loaded=${hero?.loaded}`
    );
    await ctx.close();
  }

  // ---------- Admin session ----------
  const actx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const page = await actx.newPage();
  const uiErrors = [];
  const adminRequests = [];
  page.on('pageerror', (e) => uiErrors.push(String(e)));
  page.on('dialog', (d) => d.accept());
  page.on('request', (r) => adminRequests.push(r.url()));
  await page.goto(`${BASE}/admin`);
  await page.fill('input[type=email]', ADMIN_EMAIL);
  await page.fill('input[type=password]', ADMIN_PASSWORD);
  await page.click('button[type=submit]');
  await page.waitForSelector('text=Templates & Overrides', { timeout: 15000 });
  const uiJwt = await page.evaluate(() => {
    for (let i = 0; i < localStorage.length; i++) {
      const v = localStorage.getItem(localStorage.key(i));
      if (v && v.split('.').length === 3 && v.length > 60) return v;
    }
    return null;
  });

  // ---------- AUD-030: fleet offline / online ----------
  {
    const room = await newRoom('Fleet');
    const { token, deviceId } = await pair(room.id);
    await api('POST', `/api/tv/${room.id}/heartbeat`, null, { platform: 'mini-pc' }, { 'X-Device-Token': token });
    if (!DB_PATH) throw new Error('DB_PATH is required for the fleet check');
    // Age the last heartbeat past 3 missed beats; the server's 30 s sweep must notice.
    const raw = new DatabaseSync(DB_PATH);
    raw.prepare(`UPDATE devices SET last_heartbeat_at = ? WHERE id = ?`).run(new Date(Date.now() - 10 * 60_000).toISOString(), deviceId);
    raw.close();
    let status = '';
    const start = Date.now();
    while (Date.now() - start < 45_000) {
      const devices = (await api('GET', '/api/admin/devices', admin)).body.devices || [];
      status = devices.find((d) => d.id === deviceId)?.status || '';
      if (status === 'offline') break;
      await new Promise((r) => setTimeout(r, 1000));
    }
    const sweepMs = Date.now() - start;
    await page.click('text=Fleet & Activity Log');
    await page.waitForTimeout(1500);
    const badge = page.locator(`[data-testid="device-status-${deviceId}"]`);
    await badge.scrollIntoViewIfNeeded().catch(() => {});
    const offlineBadge = ((await badge.textContent().catch(() => '')) || '').trim().toLowerCase();
    await page.screenshot({ path: `${OUT}/p2-04-admin-fleet-offline.png` });

    // A live TV page beats on mount → back online.
    const tv = await tvPage(room.id, token);
    await tv.ctx.close();
    await page.click('text=Rooms & Stays');
    await page.click('text=Fleet & Activity Log');
    await page.waitForTimeout(9000); // dashboard polls every 8 s
    const onlineBadge = ((await badge.textContent().catch(() => '')) || '').trim().toLowerCase();
    await page.screenshot({ path: `${OUT}/p2-05-admin-fleet-online.png` });
    record(
      'P2-ADMIN-FLEET-OFFLINE',
      status === 'offline' && offlineBadge === 'offline' && onlineBadge === 'online',
      `api=${status} after ${sweepMs} ms; badge offline=${offlineBadge} → after TV opened=${onlineBadge}`
    );
  }

  // ---------- REQ-024: Guest Profiles panel ----------
  {
    const g = await api('POST', '/api/admin/guests', admin, { propertyId: PROP, firstName: `Profile${runId}`, lastName: 'Ui' });
    if (g.status !== 201) throw new Error(JSON.stringify(g.body));
    const guestId = g.body.id;
    await page.click('text=Guests & Reservations');
    const row = page.locator(`[data-testid="guest-row-${guestId}"]`);
    await row.waitFor({ timeout: 10000 });
    const tmpPng = path.join(OUT, 'guest-upload.png');
    fs.writeFileSync(tmpPng, pngBuffer);
    await page.setInputFiles(`[data-testid="guest-photo-input-${guestId}"]`, tmpPng);
    fs.rmSync(tmpPng, { force: true });
    let portrait = null;
    for (let i = 0; i < 40 && !(portrait && portrait.loaded); i++) {
      await page.waitForTimeout(250);
      portrait = await row.locator('img').first().evaluate((img) => ({ src: img.getAttribute('src'), loaded: img.complete && img.naturalWidth > 0 })).catch(() => null);
    }
    await row.scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${OUT}/p2-06-admin-guest-photo.png` });
    const photoOk = Boolean(portrait?.loaded) && /sig=/.test(portrait?.src || '') && !(uiJwt && String(portrait?.src).includes(uiJwt));

    await row.locator('button', { hasText: 'Edit' }).click();
    await row.locator('input[aria-label="Last name"]').fill('Edited');
    await row.locator('input[aria-label="Email"]').fill(`p2-${runId}@example.invalid`);
    await row.locator('button', { hasText: 'Save' }).click();
    await page.waitForTimeout(1500);
    const afterEdit = (await api('GET', '/api/admin/guests', admin)).body.guests?.find((x) => x.id === guestId) ||
      (await api('GET', '/api/state', admin)).body.guests?.find((x) => x.id === guestId);
    const editOk = afterEdit?.lastName === 'Edited' && afterEdit?.email === `p2-${runId}@example.invalid`;

    await page.locator(`[data-testid="guest-row-${guestId}"] button[aria-label^="Delete"]`).click();
    await page.waitForTimeout(1500);
    const afterDelete = (await api('GET', '/api/admin/guests', admin)).body.guests?.find((x) => x.id === guestId);
    const rowGone = (await page.locator(`[data-testid="guest-row-${guestId}"]`).count()) === 0;
    await page.screenshot({ path: `${OUT}/p2-07-admin-guest-deleted.png` });
    record(
      'P2-ADMIN-GUEST-PROFILE-UI',
      photoOk && editOk && !afterDelete && rowGone && uiErrors.length === 0,
      `photo=${photoOk} (src=${String(portrait?.src || '').replace(/sig=[^&]+/, 'sig=…')}) edit=${editOk} deleted=${!afterDelete} rowGone=${rowGone} pageErrors=${JSON.stringify(uiErrors)}`
    );
  }

  // ---------- AUD-033: admin URLs ----------
  {
    const leaking = adminRequests.filter((u) => (uiJwt && u.includes(uiJwt)) || /[?&](token|authToken)=/.test(u));
    const stream = adminRequests.find((u) => u.includes('/api/admin/stream?'));
    record(
      'P2-ADMIN-NO-TOKEN-URLS',
      Boolean(uiJwt) && leaking.length === 0 && Boolean(stream && /[?&]ticket=/.test(stream)),
      `requests=${adminRequests.length} leaking=${leaking.length} stream=${stream ? stream.replace(/ticket=[^&]+/, 'ticket=…').replace(BASE, '') : 'none'}`
    );
  }
  await actx.close();
} catch (err) {
  record('P2-E2E-HARNESS', false, String(err && err.stack ? err.stack : err));
} finally {
  await browser.close();
}

fs.writeFileSync(path.join(OUT, 'p2-e2e-results.json'), JSON.stringify(results, null, 2));
process.exit(results.every((r) => r.pass) ? 0 : 1);
