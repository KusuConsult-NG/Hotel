#!/usr/bin/env node
/**
 * Android TV emulator E2E for the kiosk APK (REQ-044, emulator part only).
 *
 * Runs on a machine with `adb` connected to one booted emulator, and the app server
 * listening on the host at port 3001 (the debug APK opens http://10.0.2.2:3001).
 * Remote keys are sent with `adb shell input keyevent`, so they go through the Android
 * input stack and the kiosk's dispatchKeyEvent, as a TV remote's keys would. The page is
 * read over the WebView DevTools socket, which only debug builds expose.
 *
 * Not covered, and still BLOCKED: a physical TV, its IR/Bluetooth remote and HDMI-CEC.
 *
 * Env: BASE (default http://localhost:3001), ADMIN_EMAIL, ADMIN_PASSWORD, APK, OUT (evidence dir).
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const BASE = process.env.BASE || 'http://localhost:3001';
const APK = process.env.APK || 'android-tv-app/app/build/outputs/apk/debug/app-debug.apk';
const OUT = process.env.OUT || 'emulator-e2e-out';
const PKG = 'com.smarthoteltv.kiosk';
const { ADMIN_EMAIL, ADMIN_PASSWORD } = process.env;
fs.mkdirSync(OUT, { recursive: true });

const results = [];
function record(id, pass, detail) {
  results.push({ id, pass, detail });
  console.log(JSON.stringify({ id, pass, detail }));
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const adb = (...args) => execFileSync('adb', args, { encoding: 'utf8', maxBuffer: 64 << 20 });
const keyLog = [];
const foreground = () => {
  try {
    return (adb('shell', 'dumpsys', 'activity', 'activities').match(/topResumedActivity=.*?\{[^}]*\s(\S+\/\S+)/) || [])[1] || null;
  } catch {
    return null;
  }
};
const key = async (name) => {
  adb('shell', 'input', 'keyevent', name);
  await sleep(900);
  let pid = '';
  try {
    pid = adb('shell', 'pidof', PKG).trim();
  } catch {}
  keyLog.push({ key: name, appPid: pid || null, foreground: foreground() });
};
function screenshot(name) {
  const png = execFileSync('adb', ['exec-out', 'screencap', '-p'], { maxBuffer: 64 << 20 });
  fs.writeFileSync(path.join(OUT, name), png);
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

// ---- minimal CDP client over the WebView DevTools socket ----
let cdp = null;
async function connectWebView(timeoutMs = 90000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const sockets = adb('shell', 'cat', '/proc/net/unix')
        .split('\n')
        .map((l) => l.match(/@(webview_devtools_remote_\d+)/)?.[1])
        .filter(Boolean);
      const pid = adb('shell', 'pidof', PKG).trim();
      const socket = sockets.find((s) => s.endsWith(`_${pid}`));
      if (socket) {
        adb('forward', 'tcp:9222', `localabstract:${socket}`);
        const targets = await (await fetch('http://localhost:9222/json')).json();
        const page = targets.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
        if (page) {
          const ws = new WebSocket(page.webSocketDebuggerUrl);
          await new Promise((ok, fail) => {
            ws.onopen = ok;
            ws.onerror = fail;
          });
          let id = 0;
          const pending = new Map();
          const failAll = (why) => {
            for (const [, done] of pending) done({ error: { message: why } });
            pending.clear();
          };
          ws.onclose = () => failAll('DevTools socket closed');
          ws.onmessage = (m) => {
            const msg = JSON.parse(m.data);
            if (msg.id && pending.has(msg.id)) {
              pending.get(msg.id)(msg);
              pending.delete(msg.id);
            }
          };
          const version = await (await fetch('http://localhost:9222/json/version')).json().catch(() => ({}));
          cdp = {
            ws,
            version,
            send: (method, params = {}) =>
              new Promise((ok) => {
                id += 1;
                const myId = id;
                const timer = setTimeout(() => {
                  pending.delete(myId);
                  ok({ error: { message: `CDP ${method} timed out` } });
                }, 10000);
                pending.set(myId, (msg) => {
                  clearTimeout(timer);
                  ok(msg);
                });
                if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ id: myId, method, params }));
                else {
                  clearTimeout(timer);
                  pending.delete(myId);
                  ok({ error: { message: 'DevTools socket not open' } });
                }
              }),
          };
          return cdp;
        }
      }
    } catch {
      // not up yet
    }
    await sleep(1500);
  }
  throw new Error('WebView DevTools socket never appeared');
}
async function evaluate(expression) {
  const r = await cdp.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (r.error) throw new Error(r.error.message);
  return r.result?.result?.value;
}
async function waitFor(expression, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const v = await evaluate(expression).catch(() => null);
    if (v) return v;
    await sleep(700);
  }
  return null;
}
function launch() {
  adb('shell', 'am', 'start', '-W', '-n', `${PKG}/.MainActivity`);
}

const GUEST = 'Emulator Guest';
const localDate = (offset) => new Date(Date.now() + offset * 864e5).toISOString().slice(0, 10);

try {
  // ---- install and first launch: the kiosk opens the pairing page ----
  adb('install', '-r', '-g', APK);
  adb('shell', 'pm', 'clear', PKG);
  launch();
  await connectWebView();
  record('EMU-WEBVIEW', true, { browser: cdp.version.Browser, userAgent: cdp.version['User-Agent'] });

  const code = await waitFor(
    `(() => { const t = document.querySelector('.font-mono')?.textContent?.trim(); return t && /^[A-Z2-9]{3}-[A-Z2-9]{3}$/.test(t) ? t : null; })()`,
    60000
  );
  const href0 = await evaluate('location.href');
  record('EMU-PAIR-SCREEN', Boolean(code) && href0.startsWith('http://10.0.2.2:3001/pair'), { href: href0, codeShown: Boolean(code) });
  screenshot('emu-01-pairing.png');

  // ---- front desk pairs the TV to a room with a checked-in guest ----
  const login = await api('POST', '/api/auth/login', null, { email: ADMIN_EMAIL, password: ADMIN_PASSWORD });
  if (login.status !== 200) throw new Error(`admin login ${login.status}`);
  const admin = login.body.token;
  const prop = await api('POST', '/api/admin/properties', admin, { name: 'Emulator Hotel', type: 'hotel' });
  const guide = ['room', 'dining', 'services', 'local', 'room'].map((category, i) => ({
    id: `emu-${i}`,
    category,
    title: `Guide card ${i + 1}`,
    description: `Full details for guide card ${i + 1}. `.repeat(4).trim(),
  }));
  await api('PUT', `/api/admin/properties/${prop.body.id}`, admin, { guestGuide: guide });
  const room = await api('POST', '/api/admin/rooms', admin, { propertyId: prop.body.id, name: 'Emulator Suite', roomNumber: 'E-1' });
  const stay = await api('PUT', `/api/admin/rooms/${room.body.id}/stay`, admin, {
    guestName: GUEST,
    checkIn: localDate(0),
    checkOut: localDate(2),
    checkoutTime: '11:00 AM',
    status: 'active',
    modeOverride: 'auto',
  });
  const claim = await api('POST', '/api/admin/pairing/claim', admin, { code, roomId: room.body.id });
  record('EMU-CLAIM', claim.status === 200 && stay.status === 200, { claim: claim.status, stay: stay.status });

  const onTv = await waitFor(`location.pathname === '/tv/${room.body.id}' && document.body.innerText.includes('Emulator')`, 45000);
  record('EMU-PAIRED-TV-PAGE', Boolean(onTv), { href: await evaluate('location.href') });
  await sleep(2500);
  screenshot('emu-02-tv-welcome.png');

  // ---- remote keys through Android's input stack ----
  const state = () =>
    evaluate(`({
      guide: !!document.querySelector('[role="dialog"][aria-label="Guest Guide"]'),
      focused: document.querySelector('[data-testid^="guide-card-"][data-focused="true"]')?.getAttribute('data-testid') ?? null,
      detail: !!document.querySelector('[data-testid="guide-detail"]'),
      detailTitle: document.querySelector('[data-testid="guide-detail"]')?.getAttribute('aria-label') ?? null,
    })`);
  const steps = {};
  await key('KEYCODE_DPAD_DOWN');
  steps.open = await state();
  await key('KEYCODE_DPAD_DOWN');
  steps.intoGrid = await state();
  await key('KEYCODE_DPAD_RIGHT');
  steps.right = await state();
  const focusedTitle = await evaluate(
    `document.querySelector('[data-testid^="guide-card-"][data-focused="true"] h3')?.textContent ?? null`
  );
  await key('KEYCODE_DPAD_CENTER');
  steps.ok = await state();
  screenshot('emu-03-guide-detail.png');
  await key('KEYCODE_BACK');
  steps.back1 = await state();
  await key('KEYCODE_BACK');
  steps.back2 = await state();
  const stillRunning = adb('shell', 'pidof', PKG).trim() !== '';
  record(
    'EMU-DPAD-GUIDE',
    steps.open.guide &&
      Boolean(steps.intoGrid.focused) &&
      Boolean(steps.right.focused) &&
      steps.right.focused !== steps.intoGrid.focused &&
      steps.ok.detail &&
      Boolean(focusedTitle) && steps.ok.detailTitle === focusedTitle &&
      !steps.back1.detail &&
      steps.back1.guide &&
      !steps.back2.guide &&
      stillRunning,
    { steps, focusedTitle, stillRunning }
  );

  // ---- kiosk stays on its server ----
  await evaluate(`location.href = 'https://example.com/'; true`);
  await sleep(3000);
  const afterNav = await evaluate('location.href');
  record('EMU-NAV-LOCK', afterNav.startsWith(`http://10.0.2.2:3001/tv/${room.body.id}`), { afterNav });

  // ---- TV is reported online to the server ----
  const health = await api('GET', '/api/health');
  record('EMU-ONLINE', health.body.activeDisplays >= 1, { activeDisplays: health.body.activeDisplays });

  // ---- power cycle the app: it reopens the paired room, not the pairing page ----
  cdp.ws.close();
  adb('shell', 'am', 'force-stop', PKG);
  await sleep(1500);
  launch();
  await connectWebView();
  const back = await waitFor(`location.pathname === '/tv/${room.body.id}' && document.body.innerText.includes('Emulator')`, 45000);
  record('EMU-RELAUNCH-PERSISTS', Boolean(back), { href: await evaluate('location.href') });
  screenshot('emu-04-after-relaunch.png');
} catch (error) {
  record('EMU-EXCEPTION', false, { error: String(error?.stack || error), keyLog });
  try {
    screenshot('emu-99-failure.png');
    const log = adb('logcat', '-d', '-t', '3000');
    fs.writeFileSync(path.join(OUT, 'logcat.txt'), log);
    const relevant = log
      .split('\n')
      .filter((l) => /smarthoteltv|ActivityTaskManager|AndroidRuntime|chromium|WindowManager.*Back|FATAL|BackNavigation/i.test(l))
      .slice(-80);
    console.log('---- logcat (filtered) ----\n' + relevant.join('\n'));
  } catch {}
}
console.log(JSON.stringify({ keyLog }));

fs.writeFileSync(path.join(OUT, 'emulator-e2e.json'), JSON.stringify(results, null, 2));
const failed = results.filter((r) => !r.pass);
console.log(`emulator e2e: ${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
