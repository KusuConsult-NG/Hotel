/**
 * Browser E2E for the last two FAILED requirements (Playwright + Chromium; TV 1920×1080, admin 1600×1000).
 * Prereqs as tests/e2e/audit-e2e.mjs: server on BASE with a seed:dev database and the built SPA.
 * Run: BASE=http://localhost:3211 OUT=<dir> node tests/e2e/final-e2e.mjs
 *
 *  FINAL-TV-GUIDE-ENTER-DETAIL     ▼ opens the guide, ▼▼ moves into and down the card grid, OK opens the focused card's
 *                                  detail, Back returns to the grid (guide still open), Back again closes the guide (AUD-037)
 *  FINAL-TV-GUIDE-APP-NO-POPUP     OK on an app tile without the Android bridge never opens a window/tab or navigates
 *                                  away; the guest sees a cast hint instead (AUD-037)
 *  FINAL-TV-GUIDE-ANDROID-BRIDGE   with a stubbed window.AndroidBridge, OK on Netflix calls launchApp('com.netflix.ninja')
 *                                  (web side only; launching on a physical TV is BLOCKED — no hardware)
 *  FINAL-ADMIN-PROPERTY-ARCHIVE-UI Archive from the dashboard: badge + read-only banner, Add Room hidden, the property's
 *                                  paired TV returns to the pairing screen (REQ-023)
 *  FINAL-ADMIN-PROPERTY-RESTORE-UI Restore from the banner re-enables editing (REQ-023)
 *  FINAL-ADMIN-PROPERTY-DELETE-UI  Delete permanently stays disabled until the exact name is typed; deletion removes the
 *                                  property from the dashboard and the API (REQ-023)
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const BASE = process.env.BASE || 'http://localhost:3211';
const OUT = process.env.OUT || path.resolve('final-shots');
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

async function newRoom(propertyId, label) {
  seq += 1;
  const room = await api('POST', '/api/admin/rooms', admin, { propertyId, name: `Final ${label} ${seq}`, roomNumber: `F-${runId}-${seq}` });
  if (room.status !== 201) throw new Error(JSON.stringify(room.body));
  return room.body;
}

async function roomWithGuest(guestName, propertyId = PROP) {
  const room = await newRoom(propertyId, 'Guide');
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
async function tvPage(roomId, deviceToken, initScript) {
  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
  await ctx.addInitScript(([k, v]) => {
    if (!localStorage.getItem(k)) localStorage.setItem(k, v);
  }, [`${DEVICE_TOKEN_PREFIX}${roomId}`, deviceToken]);
  if (initScript) await ctx.addInitScript(initScript);
  const page = await ctx.newPage();
  // Registered after the TV page exists, so only windows the app opens are counted.
  const popups = [];
  ctx.on('page', (p) => popups.push(p.url()));
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(`${BASE}/tv/${roomId}`);
  await page.waitForSelector('h1', { timeout: 15000 });
  await page.waitForTimeout(1200);
  return { ctx, page, popups, errors };
}

const guideOpen = (page) => page.locator('[role="dialog"][aria-label="Guest Guide"]').count().then((n) => n > 0);
const focusedCard = (page) =>
  page.evaluate(() => document.querySelector('[data-testid^="guide-card-"][data-focused="true"]')?.getAttribute('data-testid') ?? null);

try {
  // ---------- AUD-037: guide cards open with OK, Back unwinds one layer at a time ----------
  {
    // A property with five guide cards, so ▼ row navigation has a second row to move into.
    const gp = await api('POST', '/api/admin/properties', admin, { name: `Final Guide ${runId}`, type: 'hotel' });
    if (gp.status !== 201) throw new Error(JSON.stringify(gp.body));
    const guide = ['room', 'dining', 'services', 'local', 'room'].map((category, i) => ({
      id: `fg-${i}`,
      category,
      title: `Guide card ${i + 1}`,
      description: `Full details for guide card ${i + 1}. `.repeat(6).trim(),
      highlight: i === 2 ? 'Open 24 h' : undefined,
    }));
    const upd = await api('PUT', `/api/admin/properties/${gp.body.id}`, admin, { guestGuide: guide });
    if (upd.status !== 200) throw new Error(JSON.stringify(upd.body));
    const room = await roomWithGuest('Guidekeys', gp.body.id);
    const { token } = await pair(room.id);
    const { ctx, page, errors } = await tvPage(room.id, token);
    const steps = {};
    await page.keyboard.press('ArrowDown'); // open guide (tabs focused, "All Guides")
    await page.waitForTimeout(300);
    steps.open = await guideOpen(page);
    const cardCount = await page.locator('[data-testid^="guide-card-"]').count();
    await page.keyboard.press('ArrowDown'); // into grid → card 0
    await page.waitForTimeout(150);
    steps.firstFocus = await focusedCard(page);
    await page.keyboard.press('ArrowDown'); // down one row → card 2
    await page.waitForTimeout(150);
    steps.rowFocus = await focusedCard(page);
    const expectedTitle = await page.locator('[data-testid="guide-card-2"] h3').textContent().catch(() => null);
    await page.keyboard.press('Enter');
    await page.waitForTimeout(300);
    const detail = page.locator('[data-testid="guide-detail"]');
    steps.detailVisible = await detail.isVisible().catch(() => false);
    steps.detailTitle = await detail.locator('h3').textContent().catch(() => null);
    await page.screenshot({ path: `${OUT}/final-01-tv-guide-detail.png` });
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
    steps.afterBack1 = { detail: await detail.count(), guide: await guideOpen(page), focus: await focusedCard(page) };
    await page.screenshot({ path: `${OUT}/final-02-tv-guide-back-to-grid.png` });
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
    steps.afterBack2 = { guide: await guideOpen(page) };
    const pass =
      steps.open &&
      cardCount >= 3 &&
      steps.firstFocus === 'guide-card-0' &&
      steps.rowFocus === 'guide-card-2' &&
      steps.detailVisible &&
      Boolean(expectedTitle) &&
      steps.detailTitle === expectedTitle &&
      steps.afterBack1.detail === 0 &&
      steps.afterBack1.guide &&
      steps.afterBack1.focus === 'guide-card-2' &&
      !steps.afterBack2.guide &&
      errors.length === 0;
    record('FINAL-TV-GUIDE-ENTER-DETAIL', pass, `cards=${cardCount} title=${JSON.stringify(expectedTitle)} steps=${JSON.stringify(steps)} pageErrors=${JSON.stringify(errors)}`);
    await ctx.close();

    // ---------- AUD-037: app tiles never leave the kiosk ----------
    const t2 = await tvPage(room.id, token);
    const startUrl = t2.page.url();
    await t2.page.keyboard.press('ArrowDown');
    await t2.page.waitForTimeout(250);
    await t2.page.keyboard.press('ArrowLeft'); // tabs wrap: All → Apps & Cast
    await t2.page.waitForTimeout(200);
    await t2.page.keyboard.press('ArrowDown'); // Netflix tile
    await t2.page.waitForTimeout(150);
    const appFocus = await t2.page.evaluate(() => document.querySelector('[data-testid^="guide-app-"][data-focused="true"]')?.textContent ?? null);
    await t2.page.keyboard.press('Enter');
    await t2.page.waitForTimeout(800);
    const feedback = await t2.page.locator('[data-testid="guide-launch-feedback"]').textContent().catch(() => null);
    await t2.page.screenshot({ path: `${OUT}/final-03-tv-guide-app-hint.png` });
    const pass2 =
      Boolean(appFocus && appFocus.includes('Netflix')) &&
      t2.popups.length === 0 &&
      t2.page.url() === startUrl &&
      Boolean(feedback && /isn't available on this display/.test(feedback)) &&
      (await guideOpen(t2.page));
    record('FINAL-TV-GUIDE-APP-NO-POPUP', pass2, `focus=${JSON.stringify(appFocus)} popups=${JSON.stringify(t2.popups)} url=${t2.page.url()} feedback=${JSON.stringify(feedback)}`);
    await t2.ctx.close();

    // ---------- Android bridge dispatch (stub) ----------
    const t3 = await tvPage(room.id, token, () => {
      window.__launched = [];
      window.AndroidBridge = { launchApp: (pkg) => window.__launched.push(pkg) };
    });
    await t3.page.keyboard.press('ArrowDown');
    await t3.page.waitForTimeout(250);
    await t3.page.keyboard.press('ArrowLeft');
    await t3.page.waitForTimeout(200);
    await t3.page.keyboard.press('ArrowDown');
    await t3.page.waitForTimeout(150);
    await t3.page.keyboard.press('Enter');
    await t3.page.waitForTimeout(400);
    const launched = await t3.page.evaluate(() => window.__launched);
    const fb3 = await t3.page.locator('[data-testid="guide-launch-feedback"]').textContent().catch(() => null);
    record(
      'FINAL-TV-GUIDE-ANDROID-BRIDGE',
      JSON.stringify(launched) === JSON.stringify(['com.netflix.ninja']) && t3.popups.length === 0 && /Launching Netflix/.test(fb3 || ''),
      `launched=${JSON.stringify(launched)} feedback=${JSON.stringify(fb3)} (stubbed bridge; physical launch BLOCKED)`
    );
    await t3.ctx.close();
  }

  // ---------- REQ-023: archive / restore / delete from the dashboard ----------
  {
    const propName = `Final Lifecycle ${runId}`;
    const created = await api('POST', '/api/admin/properties', admin, { name: propName, type: 'hotel' });
    if (created.status !== 201) throw new Error(JSON.stringify(created.body));
    const prop = created.body;
    const room = await newRoom(prop.id, 'Lifecycle');
    const { token } = await pair(room.id);
    const tv = await tvPage(room.id, token);

    const actx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
    const page = await actx.newPage();
    const uiErrors = [];
    const dialogs = [];
    page.on('pageerror', (e) => uiErrors.push(String(e)));
    page.on('dialog', (d) => {
      dialogs.push(d.message());
      d.accept();
    });
    await page.goto(`${BASE}/admin`);
    await page.fill('input[type=email]', ADMIN_EMAIL);
    await page.fill('input[type=password]', ADMIN_PASSWORD);
    await page.click('button[type=submit]');
    await page.waitForSelector('text=Templates & Overrides', { timeout: 15000 });
    await page.getByRole('button', { name: new RegExp(propName) }).click();
    await page.waitForSelector('[data-testid="property-archive"]', { timeout: 8000 });
    await page.click('[data-testid="property-archive"]');
    await page.waitForSelector('[data-testid="property-archived-banner"]', { timeout: 8000 }).catch(() => {});
    const banner = await page.locator('[data-testid="property-archived-banner"]').isVisible().catch(() => false);
    const badge = await page.locator(`[data-testid="property-archived-badge-${prop.id}"]`).isVisible().catch(() => false);
    const addRoomVisible = await page.getByRole('button', { name: 'Add Room' }).isVisible().catch(() => false);
    const stayButtons = await page.getByRole('button', { name: 'Stay / Occasion' }).count();
    const pairOptions = await page.locator('select option').evaluateAll((os) => os.map((o) => o.value));
    const pairListsArchived = pairOptions.includes(room.id);
    await tv.page.waitForURL(/\/pair/, { timeout: 10000 }).catch(() => {});
    const tvUrl = tv.page.url();
    const apiProp = (await api('GET', '/api/state', admin)).body.properties.find((p) => p.id === prop.id);
    await page.screenshot({ path: `${OUT}/final-04-admin-property-archived.png` });
    await tv.page.screenshot({ path: `${OUT}/final-05-tv-unpaired-after-archive.png` });
    record(
      'FINAL-ADMIN-PROPERTY-ARCHIVE-UI',
      banner && badge && !addRoomVisible && stayButtons === 0 && !pairListsArchived && tvUrl.includes('/pair') && Boolean(apiProp?.archivedAt) && dialogs.length === 1,
      `banner=${banner} badge=${badge} addRoomVisible=${addRoomVisible} stayButtons=${stayButtons} pairListsArchivedRoom=${pairListsArchived} tvUrl=${tvUrl} archivedAt=${apiProp?.archivedAt} confirm=${JSON.stringify(dialogs)}`
    );
    await tv.ctx.close();

    await page.click('[data-testid="property-restore"]');
    await page.waitForSelector('[data-testid="property-archived-banner"]', { state: 'detached', timeout: 8000 }).catch(() => {});
    const bannerGone = (await page.locator('[data-testid="property-archived-banner"]').count()) === 0;
    const addRoomBack = await page.getByRole('button', { name: 'Add Room' }).isVisible().catch(() => false);
    const restoredProp = (await api('GET', '/api/state', admin)).body.properties.find((p) => p.id === prop.id);
    record('FINAL-ADMIN-PROPERTY-RESTORE-UI', bannerGone && addRoomBack && !restoredProp?.archivedAt, `bannerGone=${bannerGone} addRoom=${addRoomBack} archivedAt=${restoredProp?.archivedAt}`);

    await page.click('[data-testid="property-archive"]');
    await page.waitForSelector('[data-testid="property-delete-open"]', { timeout: 8000 });
    await page.click('[data-testid="property-delete-open"]');
    const submit = page.locator('[data-testid="property-delete-submit"]');
    const disabledEmpty = await submit.isDisabled();
    await page.fill('[data-testid="property-delete-confirm"]', propName.slice(0, -1));
    const disabledWrong = await submit.isDisabled();
    await page.fill('[data-testid="property-delete-confirm"]', propName);
    const enabledExact = await submit.isEnabled();
    await page.screenshot({ path: `${OUT}/final-06-admin-property-delete-confirm.png` });
    await submit.click();
    await page.waitForSelector(`[data-testid="property-archived-badge-${prop.id}"]`, { state: 'detached', timeout: 8000 }).catch(() => {});
    await page.waitForTimeout(500);
    const tabGone = (await page.getByRole('button', { name: new RegExp(propName) }).count()) === 0;
    const after = await api('GET', '/api/state', admin);
    const stillListed = after.body.properties.some((p) => p.id === prop.id);
    const roomTv = await api('GET', `/api/tv/${room.id}`, null, null, { 'X-Device-Token': token });
    await page.screenshot({ path: `${OUT}/final-07-admin-property-deleted.png` });
    record(
      'FINAL-ADMIN-PROPERTY-DELETE-UI',
      disabledEmpty && disabledWrong && enabledExact && tabGone && !stillListed && roomTv.status !== 200 && uiErrors.length === 0,
      `disabled(empty)=${disabledEmpty} disabled(wrong)=${disabledWrong} enabled(exact)=${enabledExact} tabGone=${tabGone} stillListed=${stillListed} tvStatus=${roomTv.status} pageErrors=${JSON.stringify(uiErrors)}`
    );
    await actx.close();
  }
} catch (err) {
  record('FINAL-E2E-HARNESS', false, String(err && err.stack ? err.stack : err));
} finally {
  await browser.close();
}

fs.writeFileSync(path.join(OUT, 'final-e2e-results.json'), JSON.stringify(results, null, 2));
process.exit(results.every((r) => r.pass) ? 0 : 1);
