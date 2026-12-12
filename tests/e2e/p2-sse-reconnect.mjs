/**
 * P2-SSE-RECONNECT-AFTER-RESTART: the TV stream now opens with single-use tickets (AUD-033),
 * so reconnection is done by the client (fresh ticket per attempt), not by EventSource itself.
 * This script owns its server: it starts it, opens a paired TV, kills the server, starts it
 * again on the same port and database, then changes the room from the API and expects the
 * open TV page to show the change without a reload.
 *
 * Run: DB_PATH=<seeded db> UPLOADS_DIR=<dir> OUT=<dir> PORT=3221 node tests/e2e/p2-sse-reconnect.mjs
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const PORT = Number(process.env.PORT || 3221);
const BASE = `http://localhost:${PORT}`;
const OUT = process.env.OUT || path.resolve('p2-shots');
const PROP = process.env.E2E_PROPERTY_ID || 'prop-dev-apartments';
const ADMIN_EMAIL = process.env.E2E_ADMIN_EMAIL || 'dev-admin@demo.local';
const ADMIN_PASSWORD = process.env.E2E_ADMIN_PASSWORD || 'dev-admin-pass-123';
fs.mkdirSync(OUT, { recursive: true });
if (!process.env.DB_PATH) throw new Error('DB_PATH is required');

function startServer() {
  // One process (no npx/tsx wrapper), so killing it really frees the port.
  const child = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], {
    env: { ...process.env, PORT: String(PORT), NODE_ENV: 'development' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', () => {});
  child.stderr.on('data', () => {});
  return child;
}
async function waitHealthy(ms = 20000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try {
      if ((await fetch(`${BASE}/api/health`)).ok) return true;
    } catch {
      // not up yet
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  return false;
}
async function stopServer(child) {
  if (child.exitCode === null && child.signalCode === null) {
    const exited = new Promise((r) => child.once('exit', r));
    child.kill('SIGTERM');
    await Promise.race([exited, new Promise((r) => setTimeout(r, 5000))]);
  }
  // Make sure the port is free before starting again.
  const end = Date.now() + 10000;
  while (Date.now() < end) {
    try {
      await fetch(`${BASE}/api/health`);
      await new Promise((r) => setTimeout(r, 300));
    } catch {
      return;
    }
  }
}
async function api(method, url, token, body, headers = {}) {
  const res = await fetch(`${BASE}${url}`, {
    method,
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });
  const t = await res.text();
  return { status: res.status, body: t ? JSON.parse(t) : {} };
}

let server = startServer();
let result = { id: 'P2-SSE-RECONNECT-AFTER-RESTART', pass: false, detail: '' };
const browser = await chromium.launch();
try {
  if (!(await waitHealthy())) throw new Error('server did not start');
  const admin = (await api('POST', '/api/auth/login', null, { email: ADMIN_EMAIL, password: ADMIN_PASSWORD })).body.token;
  const room = (await api('POST', '/api/admin/rooms', admin, { propertyId: PROP, name: 'Reconnect Room', roomNumber: `RC-${Date.now().toString(36).slice(-5)}` })).body;
  const init = await api('POST', '/api/pairing/init');
  const claim = await api('POST', '/api/admin/pairing/claim', admin, { code: init.body.code, roomId: room.id });
  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
  await ctx.addInitScript(([k, v]) => {
    if (!localStorage.getItem(k)) localStorage.setItem(k, v);
  }, [`smart_hotel_tv_device_token_${room.id}`, claim.body.session.deviceToken]);
  const page = await ctx.newPage();
  const streamUrls = [];
  page.on('request', (r) => {
    if (r.url().includes('/stream?')) streamUrls.push(r.url());
  });
  await page.goto(`${BASE}/tv/${room.id}`);
  await page.waitForSelector('h1', { timeout: 15000 });
  const before = await page.textContent('h1');

  await stopServer(server);
  await page.waitForTimeout(3000); // TV notices the drop and starts its backoff
  server = startServer();
  if (!(await waitHealthy())) throw new Error('server did not restart');
  const restartedAt = Date.now();
  // Give the client its reconnect attempt (backoff ≤ 8 s at this point), then change the room.
  await page.waitForTimeout(9000);
  await api('POST', `/api/admin/rooms/${room.id}/maintenance`, admin, { enabled: true });
  let after = '';
  const end = Date.now() + 15000;
  while (Date.now() < end) {
    after = (await page.textContent('h1').catch(() => '')) || '';
    if (/maintenance/i.test(after)) break;
    await page.waitForTimeout(250);
  }
  await page.screenshot({ path: `${OUT}/p2-08-sse-reconnected.png` });
  const tickets = streamUrls.map((u) => new URL(u).searchParams.get('ticket'));
  const distinctTickets = new Set(tickets).size === tickets.length;
  result.pass = /maintenance/i.test(after) && streamUrls.length >= 2 && distinctTickets && streamUrls.every((u) => !u.includes('token='));
  result.detail = `before="${before}" after="${after}" streamOpens=${streamUrls.length} distinctTickets=${distinctTickets} ` +
    `changeSeen≈${Math.round((Date.now() - restartedAt) / 1000)} s after restart`;
  await api('POST', `/api/admin/rooms/${room.id}/maintenance`, admin, { enabled: false });
  await ctx.close();
} catch (err) {
  result.detail = String(err && err.stack ? err.stack : err);
} finally {
  await browser.close();
  await stopServer(server);
}
console.log(JSON.stringify(result));
fs.writeFileSync(path.join(OUT, 'p2-sse-reconnect-result.json'), JSON.stringify(result, null, 2));
process.exit(result.pass ? 0 : 1);
