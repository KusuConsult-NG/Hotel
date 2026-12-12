/**
 * Admin dashboard browser checks for the P0 fixes (Playwright + Chromium):
 *  - ADMIN-PREVIEW-IFRAME: TV preview modal renders through a short-lived preview token.
 *  - ADMIN-PMS-SECRET-ROTATE: per-property PMS secret is generated in the UI, shown once,
 *    and authenticates the webhook (400 = authenticated, unknown room).
 * Prereqs as tests/e2e/audit-e2e.mjs (server on BASE, seed:dev database).
 * Run: BASE=http://localhost:3201 node tests/e2e/admin-flows-e2e.mjs <screenshot-dir>
 */
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const BASE = process.env.BASE || 'http://localhost:3201';
const OUT = process.argv[2] || '.';
const b = await chromium.launch();
const ctx = await b.newContext({ viewport: { width: 1600, height: 1000 } });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
await page.goto(`${BASE}/admin`);
await page.fill('input[type=email]', process.env.E2E_ADMIN_EMAIL || 'dev-admin@demo.local');
await page.fill('input[type=password]', process.env.E2E_ADMIN_PASSWORD || 'dev-admin-pass-123');
await page.click('button[type=submit]');
await page.waitForSelector('[title="Embedded 16:9 Live TV Preview"]', { timeout: 15000 });
await page.locator('[title="Embedded 16:9 Live TV Preview"]').first().click();
const frame = page.frameLocator('iframe');
const h1 = await frame.locator('h1').first().textContent({ timeout: 15000 });
const src = await page.locator('iframe').getAttribute('src');
await page.screenshot({ path: `${OUT}/13-admin-preview-modal.png` });
console.log(JSON.stringify({ check: 'ADMIN-PREVIEW-IFRAME', pass: Boolean(h1) && /preview=/.test(src) && !/authToken/.test(src), h1, srcHasPreview: /preview=/.test(src) }));
await page.keyboard.press('Escape');
await page.mouse.click(5, 5);
await page.waitForTimeout(500);
await page.locator('[title="Airbnb iCal & Hotel PMS Sync"]').first().click();
const btn = page.locator('button', { hasText: /Generate secret|Rotate secret/ });
await btn.waitFor({ timeout: 8000 });
const before = await page.locator('text=not configured').count();
page.once('dialog', (d) => d.accept());
await btn.click();
const secretEl = page.locator('p', { hasText: 'whsec_' });
await secretEl.waitFor({ timeout: 8000 });
const secretText = (await secretEl.textContent()).match(/whsec_[A-Za-z0-9_-]{43}/)[0];
await page.screenshot({ path: `${OUT}/14-admin-pms-secret-rotated.png` });
const r = await fetch(`${BASE}/api/integrations/pms/webhook`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', 'X-PMS-Webhook-Secret': secretText },
  body: JSON.stringify({ event: 'occasion', pmsRoomId: 'does-not-exist' }),
});
console.log(JSON.stringify({ check: 'ADMIN-PMS-SECRET-ROTATE', pass: secretText.length > 40 && r.status === 400, notConfiguredBefore: before === 1, webhookStatusWithNewSecret: r.status, errors }));
await b.close();
