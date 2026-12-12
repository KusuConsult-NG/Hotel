/**
 * Browser E2E for the last IMPLEMENTED — NOT VERIFIED requirements (Playwright + Chromium; TV 1920×1080, admin 1600×1000).
 * Prereqs as tests/e2e/audit-e2e.mjs: server on BASE with a seed:dev database and the built SPA.
 * Run: BASE=http://localhost:3211 OUT=<dir> node tests/e2e/verify-e2e.mjs
 *
 *  VERIFY-TV-LOGO-UPLOAD        Property Settings → Upload Logo → Save: an open TV shows the uploaded logo (loaded) live (REQ-002)
 *  VERIFY-ROLE-MANAGER-UI       a manager sees only their property, Add Room / Property Settings / Team & Staff, no Add Property /
 *                               Archive; the staff list holds only their property's staff (REQ-022)
 *  VERIFY-ROLE-RECEPTION-UI     a receptionist sees only their property, no Add Room / Property Settings / Team & Staff / Archive,
 *                               and can check a guest in from the Reservations panel (REQ-022)
 *  VERIFY-AUDIT-LOG-UI          Fleet & Activity Log shows the receptionist's check-in with actor and date; the manager's view holds
 *                               only their property's entries, the super admin's view holds both properties (REQ-031)
 *  VERIFY-CHECKOUT-PURGE-E2E    a TV showing a guest's birthday portrait; "Check Out & Purge" in the dashboard → the open TV drops
 *                               the guest live, the portrait URL is gone (404), the concierge token is refused (401), the TV cache
 *                               holds no guest name, and the reservation keeps no greeting name (REQ-020)
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const sharp = require('sharp');

const BASE = process.env.BASE || 'http://localhost:3211';
const OUT = process.env.OUT || path.resolve('verify-shots');
fs.mkdirSync(OUT, { recursive: true });
const ADMIN_EMAIL = process.env.E2E_ADMIN_EMAIL || 'dev-admin@demo.local';
const ADMIN_PASSWORD = process.env.E2E_ADMIN_PASSWORD || 'dev-admin-pass-123';
const DEVICE_TOKEN_PREFIX = 'smart_hotel_tv_device_token_';
const TZ = 'Africa/Lagos';
const STAFF_PASSWORD = 'verify-staff-pass-123';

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

const localDate = (offsetDays = 0) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(
    new Date(Date.now() + offsetDays * 864e5)
  );

const admin = must(await api('POST', '/api/auth/login', null, { email: ADMIN_EMAIL, password: ADMIN_PASSWORD }), 200, 'admin login').token;
const runId = Date.now().toString(36).slice(-4);

async function pair(roomId) {
  const init = await api('POST', '/api/pairing/init');
  const claim = must(await api('POST', '/api/admin/pairing/claim', admin, { code: init.body.code, roomId }), 200, 'pair');
  return claim.session.deviceToken;
}

const browser = await chromium.launch();
async function tvPage(roomId, deviceToken) {
  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
  await ctx.addInitScript(([k, v]) => {
    if (!localStorage.getItem(k)) localStorage.setItem(k, v);
  }, [`${DEVICE_TOKEN_PREFIX}${roomId}`, deviceToken]);
  const page = await ctx.newPage();
  await page.goto(`${BASE}/tv/${roomId}`);
  await page.waitForSelector('h1', { timeout: 15000 });
  await page.waitForTimeout(1500);
  return { ctx, page };
}
async function adminPage(email, password) {
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('dialog', (d) => d.accept());
  await page.goto(`${BASE}/admin`);
  await page.fill('input[type=email]', email);
  await page.fill('input[type=password]', password);
  await page.click('button[type=submit]');
  await page.waitForSelector('text=Rooms & Stays', { timeout: 15000 });
  await page.waitForTimeout(800);
  return { ctx, page, errors };
}
const visible = (page, role, name) => page.getByRole(role, { name, exact: false }).first().isVisible().catch(() => false);

const logoPng = await sharp({
  create: { width: 256, height: 256, channels: 4, background: { r: 196, g: 160, b: 98, alpha: 1 } },
})
  .composite([{ input: Buffer.from('<svg width="256" height="256"><circle cx="128" cy="128" r="80" fill="#1e3a5f"/></svg>') }])
  .png()
  .toBuffer();
const portraitPng = await sharp({ create: { width: 96, height: 96, channels: 3, background: '#7a3e9d' } }).png().toBuffer();

// Two fresh properties, each with staff, so role and audit scoping can be observed.
const propA = must(await api('POST', '/api/admin/properties', admin, { name: `Verify Alpha ${runId}`, type: 'hotel' }), 201, 'prop A');
const propB = must(await api('POST', '/api/admin/properties', admin, { name: `Verify Beta ${runId}`, type: 'shortlet' }), 201, 'prop B');
const roomA = must(await api('POST', '/api/admin/rooms', admin, { propertyId: propA.id, name: 'Alpha Suite', roomNumber: `VA-${runId}` }), 201, 'room A');
const roomB = must(await api('POST', '/api/admin/rooms', admin, { propertyId: propB.id, name: 'Beta Loft', roomNumber: `VB-${runId}` }), 201, 'room B');
const mgrEmail = `mgr-${runId}@verify.local`;
const deskEmail = `desk-${runId}@verify.local`;
const otherMgrEmail = `mgr-b-${runId}@verify.local`;
for (const [email, role, p] of [[mgrEmail, 'manager', propA], [deskEmail, 'receptionist', propA], [otherMgrEmail, 'manager', propB]]) {
  must(await api('POST', '/api/admin/users', admin, { email, name: email.split('@')[0], password: STAFF_PASSWORD, role, propertyId: p.id }), 201, `user ${email}`);
}
// Activity in property B that property A's staff must never see.
must(await api('PATCH', `/api/admin/rooms/${roomB.id}`, admin, { name: `Beta Loft Secret ${runId}` }), 200, 'rename B');

try {
  // ---------- REQ-002: uploaded logo on the TV ----------
  {
    const tvToken = await pair(roomA.id);
    const tv = await tvPage(roomA.id, tvToken);
    const before = await tv.page.locator('[data-testid="tv-property-logo"]').count();
    const { ctx, page, errors } = await adminPage(ADMIN_EMAIL, ADMIN_PASSWORD);
    await page.getByRole('button', { name: new RegExp(`Verify Alpha ${runId}`) }).click();
    await page.getByRole('button', { name: 'Property Settings' }).click();
    const tmp = path.join(OUT, `logo-${runId}.png`);
    fs.writeFileSync(tmp, logoPng);
    await page.locator('input[type=file]').first().setInputFiles(tmp);
    await page.waitForSelector('text=Upload Logo', { timeout: 10000 });
    await page.waitForTimeout(800);
    await page.getByRole('button', { name: /Save & Broadcast/ }).click();
    await page.waitForTimeout(1500);
    fs.rmSync(tmp, { force: true });
    await tv.page.waitForSelector('[data-testid="tv-property-logo"]', { timeout: 10000 }).catch(() => {});
    const logo = await tv.page.evaluate(() => {
      const img = document.querySelector('[data-testid="tv-property-logo"]');
      return img ? { src: img.getAttribute('src'), loaded: img.complete && img.naturalWidth > 0, w: img.naturalWidth } : null;
    });
    const nameShown = (await tv.page.textContent('body')).includes(`Verify Alpha ${runId}`);
    await tv.page.screenshot({ path: `${OUT}/verify-01-tv-uploaded-logo.png` });
    await tv.page.locator('[data-testid="tv-property-logo"]').screenshot({ path: `${OUT}/verify-01b-tv-logo-closeup.png` }).catch(() => {});
    const stored = (await api('GET', '/api/state', admin)).body.properties.find((p) => p.id === propA.id);
    record(
      'VERIFY-TV-LOGO-UPLOAD',
      before === 0 && Boolean(logo?.loaded) && logo.src === stored?.logoUrl && /^\/api\/media\//.test(logo.src) && nameShown && errors.length === 0,
      `before=${before} logo=${JSON.stringify(logo)} stored=${stored?.logoUrl} nameShown=${nameShown} (shown live without reload) pageErrors=${JSON.stringify(errors)}`
    );
    await ctx.close();
    await tv.ctx.close();
  }

  // Guest + reservation in property A, created by the API, checked in by the receptionist through the UI.
  const guest = must(await api('POST', '/api/admin/guests', admin, { propertyId: propA.id, firstName: 'Ifeoma', lastName: `Verify${runId}`, email: `ifeoma${runId}@example.test`, phone: '+2348000099999' }), 201, 'guest');
  const resv = must(
    await api('POST', '/api/admin/reservations', admin, { roomId: roomA.id, guestId: guest.id, checkInDate: localDate(0), checkOutDate: localDate(2) }),
    201,
    'reservation'
  );

  // ---------- REQ-022: manager dashboard ----------
  {
    const { ctx, page, errors } = await adminPage(mgrEmail, STAFF_PASSWORD);
    const tabs = await page.locator('button:has-text("Verify ")').allTextContents();
    const seesOther = (await page.textContent('body')).includes(`Verify Beta ${runId}`);
    const ui = {
      addProperty: await visible(page, 'button', 'Add Property'),
      addRoom: await visible(page, 'button', 'Add Room'),
      settings: await visible(page, 'button', 'Property Settings'),
      archive: (await page.locator('[data-testid="property-archive"]').count()) > 0,
      staffTab: await visible(page, 'button', 'Team & Staff'),
    };
    await page.screenshot({ path: `${OUT}/verify-02-manager-dashboard.png` });
    await page.getByRole('button', { name: 'Team & Staff' }).click();
    await page.waitForTimeout(800);
    const staffText = await page.textContent('body');
    const staffOk = staffText.includes(deskEmail) && !staffText.includes(otherMgrEmail) && !staffText.includes(ADMIN_EMAIL);
    await page.screenshot({ path: `${OUT}/verify-03-manager-staff.png` });
    record(
      'VERIFY-ROLE-MANAGER-UI',
      tabs.length === 1 && !seesOther && !ui.addProperty && ui.addRoom && ui.settings && !ui.archive && ui.staffTab && staffOk && errors.length === 0,
      `propertyTabs=${JSON.stringify(tabs)} seesOtherProperty=${seesOther} ui=${JSON.stringify(ui)} staffListScoped=${staffOk} pageErrors=${JSON.stringify(errors)}`
    );
    await ctx.close();
  }

  // ---------- REQ-022: reception dashboard + check-in ----------
  {
    const { ctx, page, errors } = await adminPage(deskEmail, STAFF_PASSWORD);
    const tabs = await page.locator('button:has-text("Verify ")').allTextContents();
    const ui = {
      addProperty: await visible(page, 'button', 'Add Property'),
      addRoom: await visible(page, 'button', 'Add Room'),
      settings: await visible(page, 'button', 'Property Settings'),
      archive: (await page.locator('[data-testid="property-archive"]').count()) > 0,
      staffTab: await visible(page, 'button', 'Team & Staff'),
      stayButton: await visible(page, 'button', 'Stay / Occasion'),
    };
    await page.screenshot({ path: `${OUT}/verify-04-reception-dashboard.png` });
    await page.getByRole('button', { name: 'Guests & Reservations' }).click();
    await page.waitForTimeout(800);
    const row = page.locator('tr', { hasText: `Verify${runId}` }).first();
    await row.getByRole('button', { name: 'Check In' }).click();
    await page.waitForTimeout(1500);
    const after = (await api('GET', '/api/admin/reservations', admin)).body.reservations.find((r) => r.id === resv.id);
    await page.screenshot({ path: `${OUT}/verify-05-reception-checked-in.png` });
    record(
      'VERIFY-ROLE-RECEPTION-UI',
      tabs.length === 1 && !ui.addProperty && !ui.addRoom && !ui.settings && !ui.archive && !ui.staffTab && ui.stayButton && after?.status === 'checked_in' && errors.length === 0,
      `propertyTabs=${JSON.stringify(tabs)} ui=${JSON.stringify(ui)} reservationStatus=${after?.status} pageErrors=${JSON.stringify(errors)}`
    );
    await ctx.close();
  }

  // ---------- REQ-031: audit log in the dashboard, tenant-scoped ----------
  {
    const { ctx, page, errors } = await adminPage(mgrEmail, STAFF_PASSWORD);
    await page.getByRole('button', { name: 'Fleet & Activity Log' }).click();
    await page.waitForSelector('[data-testid="audit-row"]', { timeout: 10000 });
    const rows = await page.locator('[data-testid="audit-row"]').evaluateAll((els) =>
      els.map((e) => ({ action: e.getAttribute('data-action'), property: e.getAttribute('data-property'), text: e.textContent }))
    );
    const checkin = rows.find((r) => r.text.includes(deskEmail) && /CHECK.?IN/i.test(r.action || ''));
    const foreign = rows.filter((r) => r.property !== propA.id || r.text.includes(`Beta Loft Secret ${runId}`));
    const hasDate = Boolean(checkin && /\d{1,2}\/\d{1,2}\/\d{2,4}/.test(checkin.text));
    await page.screenshot({ path: `${OUT}/verify-06-manager-audit-log.png`, fullPage: true });
    await ctx.close();

    const sa = await adminPage(ADMIN_EMAIL, ADMIN_PASSWORD);
    await sa.page.getByRole('button', { name: 'Fleet & Activity Log' }).click();
    await sa.page.waitForSelector('[data-testid="audit-row"]', { timeout: 10000 });
    const saRows = await sa.page.locator('[data-testid="audit-row"]').evaluateAll((els) => els.map((e) => e.getAttribute('data-property')));
    const saSeesBoth = saRows.includes(propA.id) && saRows.includes(propB.id);
    await sa.ctx.close();
    record(
      'VERIFY-AUDIT-LOG-UI',
      Boolean(checkin) && hasDate && foreign.length === 0 && rows.length > 0 && saSeesBoth && errors.length === 0,
      `managerRows=${rows.length} checkinRow=${JSON.stringify(checkin?.text)} foreignRows=${foreign.length} superAdminSeesBoth=${saSeesBoth}`
    );
  }

  // ---------- REQ-020: checkout purge end to end ----------
  {
    const fd = new FormData();
    fd.append('file', new Blob([portraitPng], { type: 'image/png' }), 'p.png');
    const up = await fetch(`${BASE}/api/admin/guests/${guest.id}/photo`, { method: 'POST', headers: { Authorization: `Bearer ${admin}` }, body: fd });
    if (up.status !== 201) throw new Error(`photo upload ${up.status}`);
    must(await api('POST', '/api/admin/occasions', admin, { roomId: roomA.id, type: 'birthday', headline: 'Happy Birthday, Ifeoma' }), 201, 'occasion');
    const roomState = (await api('GET', '/api/state', admin)).body.rooms.find((r) => r.id === roomA.id);
    const guestToken = roomState?.stay?.guestToken;
    must(await api('POST', `/api/guest/${roomA.id}/requests`, null, { type: 'housekeeping', title: 'Extra towels for Ifeoma', notes: 'Ifeoma prefers mornings' }, { 'X-Guest-Token': guestToken }), 201, 'guest request');
    const tvToken = await pair(roomA.id);
    const tv = await tvPage(roomA.id, tvToken);
    const beforeH1 = await tv.page.textContent('h1');
    const portraitSrc = await tv.page.evaluate(() => document.querySelector('[data-testid="tv-hero-image"]')?.getAttribute('src'));
    const conciergeBefore = (await api('GET', `/api/guest/${roomA.id}`, null, null, { 'X-Guest-Token': guestToken })).status;
    const portraitBefore = (await fetch(`${BASE}${portraitSrc}`)).status;
    await tv.page.screenshot({ path: `${OUT}/verify-07-tv-before-checkout.png` });

    const { ctx, page, errors } = await adminPage(ADMIN_EMAIL, ADMIN_PASSWORD);
    await page.getByRole('button', { name: new RegExp(`Verify Alpha ${runId}`) }).click(); // panel shows the selected property
    await page.getByRole('button', { name: 'Guests & Reservations' }).click();
    await page.waitForTimeout(800);
    const t0 = Date.now();
    await page.locator('tr', { hasText: `Verify${runId}` }).first().getByRole('button', { name: /Check Out & Purge/ }).click();
    await tv.page.waitForFunction(() => !document.body.innerText.includes('Ifeoma'), null, { timeout: 15000 }).catch(() => {});
    const liveMs = Date.now() - t0;
    await tv.page.waitForTimeout(800);
    const tvText = await tv.page.evaluate(() => document.body.innerText);
    const afterH1 = await tv.page.textContent('h1');
    const cache = await tv.page.evaluate(() => JSON.stringify(Object.fromEntries(Object.entries(localStorage))));
    const portraitAfter = (await fetch(`${BASE}${portraitSrc}`)).status;
    const conciergeAfter = (await api('GET', `/api/guest/${roomA.id}`, null, null, { 'X-Guest-Token': guestToken })).status;
    const res = (await api('GET', '/api/admin/reservations', admin)).body.reservations.find((r) => r.id === resv.id);
    const guestRow = (await api('GET', '/api/admin/guests', admin)).body.guests.find((g) => g.id === guest.id);
    const roomAfter = (await api('GET', '/api/state', admin)).body.rooms.find((r) => r.id === roomA.id);
    // Erase at checkout (DEC-031): nothing naming the guest remains in the admin APIs or dashboard.
    const PII = ['Ifeoma', `Verify${runId}`, `ifeoma${runId}@example.test`, '+2348000099999'];
    const adminDump = JSON.stringify([
      guestRow,
      res,
      (await api('GET', '/api/admin/requests', admin)).body.requests.filter((r) => r.roomId === roomA.id),
      (await api('GET', '/api/admin/audit', admin)).body.logs.filter((l) => l.roomId === roomA.id || l.propertyId === propA.id),
    ]);
    const piiLeft = PII.filter((v) => adminDump.includes(v));
    await page.getByRole('button', { name: 'Fleet & Activity Log' }).click();
    await page.waitForSelector('[data-testid="audit-row"]', { timeout: 10000 });
    const auditUiText = (await page.locator('[data-testid="audit-row"]').allInnerTexts()).join('\n');
    const nameInAuditUi = auditUiText.includes('Ifeoma');
    await page.screenshot({ path: `${OUT}/verify-10-admin-audit-after-erasure.png`, fullPage: true });
    await page.getByRole('button', { name: 'Guests & Reservations' }).click();
    await page.waitForTimeout(600);
    const guestsUiText = await page.locator('main').innerText().catch(() => page.evaluate(() => document.body.innerText));
    const nameInGuestsUi = guestsUiText.includes('Ifeoma') || guestsUiText.includes(`Verify${runId}`);
    await tv.page.screenshot({ path: `${OUT}/verify-08-tv-after-checkout.png` });
    await page.screenshot({ path: `${OUT}/verify-09-admin-after-checkout.png` });
    const pass =
      /Happy Birthday, Ifeoma/.test(beforeH1 || '') &&
      portraitBefore === 200 &&
      conciergeBefore === 200 &&
      !tvText.includes('Ifeoma') &&
      !cache.includes('Ifeoma') &&
      portraitAfter === 404 &&
      conciergeAfter === 401 &&
      res?.status === 'checked_out' &&
      !res?.greetingName &&
      !roomAfter?.stay &&
      !guestRow?.photoAssetId &&
      guestRow?.firstName === 'Erased guest' &&
      !guestRow?.email &&
      !guestRow?.phone &&
      piiLeft.length === 0 &&
      !nameInAuditUi &&
      !nameInGuestsUi &&
      errors.length === 0;
    record(
      'VERIFY-CHECKOUT-PURGE-E2E',
      pass,
      `before h1=${JSON.stringify(beforeH1)} portrait=${portraitBefore} concierge=${conciergeBefore}; after (TV updated ≈${liveMs} ms) h1=${JSON.stringify(afterH1)} nameOnTv=${tvText.includes('Ifeoma')} nameInCache=${cache.includes('Ifeoma')} portrait=${portraitAfter} concierge=${conciergeAfter} reservation=${res?.status} roomStay=${Boolean(roomAfter?.stay)} guestPhoto=${guestRow?.photoAssetId ?? null}; guest profile now name=${JSON.stringify(guestRow ? `${guestRow.firstName} ${guestRow.lastName}`.trim() : '-')} email=${guestRow?.email ?? null} phone=${guestRow?.phone ?? null}; PII left in admin APIs=${JSON.stringify(piiLeft)}; name in audit UI=${nameInAuditUi}; name in guests UI=${nameInGuestsUi}`
    );
    await ctx.close();
    await tv.ctx.close();
  }
} catch (err) {
  record('VERIFY-E2E-HARNESS', false, String(err && err.stack ? err.stack : err));
} finally {
  await browser.close();
}

fs.writeFileSync(path.join(OUT, 'verify-e2e-results.json'), JSON.stringify(results, null, 2));
process.exit(results.every((r) => r.pass) ? 0 : 1);
