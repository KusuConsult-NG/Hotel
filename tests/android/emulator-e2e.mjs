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
const appPid = () => {
  try {
    return adb('shell', 'pidof', PKG).trim() || null;
  } catch {
    return null; // pidof exits 1 when the app is not running
  }
};
/** ActivityManager lines where the system killed the kiosk, from the start of the test. */
const systemKills = () => {
  try {
    return adb('logcat', '-d', '-s', 'ActivityManager:I')
      .split('\n')
      .filter((l) => l.includes(`:${PKG}/`) && /Killing/.test(l))
      .map((l) => l.slice(0, 260));
  } catch {
    return [];
  }
};
/** Wait until Google Play services has kept the same process for `stableMs` after boot. */
async function waitForPlayServicesToSettle(stableMs = 20000, maxMs = 120000) {
  const end = Date.now() + maxMs;
  let last = null;
  let since = Date.now();
  while (Date.now() < end) {
    let pid = null;
    try {
      pid = adb('shell', 'pidof', 'com.google.android.gms.persistent').trim() || null;
    } catch {}
    if (pid !== last) {
      last = pid;
      since = Date.now();
    } else if (Date.now() - since >= stableMs) return { pid, settled: true };
    await sleep(2000);
  }
  return { pid: last, settled: false };
}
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
  // What the last attempt saw, so a timeout says which step never succeeded.
  let seen = {};
  while (Date.now() < deadline) {
    seen = {};
    try {
      const sockets = adb('shell', 'cat', '/proc/net/unix')
        .split('\n')
        .map((l) => l.match(/@(webview_devtools_remote_\d+)/)?.[1])
        .filter(Boolean);
      const pids = adb('shell', 'pidof', PKG).trim().split(/\s+/).filter(Boolean);
      const socket = sockets.find((s) => pids.some((pid) => s.endsWith(`_${pid}`)));
      seen = { sockets, pids, socket: socket || null, foreground: foreground() };
      if (socket) {
        adb('forward', 'tcp:9222', `localabstract:${socket}`);
        const targets = await (await fetch('http://localhost:9222/json')).json();
        seen.targets = targets.map((t) => ({ type: t.type, url: t.url, attachable: Boolean(t.webSocketDebuggerUrl) }));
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
    } catch (e) {
      seen.error = String(e?.message || e).slice(0, 200); // not up yet
    }
    await sleep(1500);
  }
  throw new Error(`WebView DevTools socket never appeared; last attempt saw ${JSON.stringify(seen)}`);
}
/** Every time the kiosk process went away during the run and the harness reattached. */
const restarts = [];
async function reconnect(reason) {
  try { cdp?.ws.close(); } catch {}
  const deadline = Date.now() + 60000;
  while (Date.now() < deadline && !appPid()) await sleep(1000);
  restarts.push({ at: new Date().toISOString(), reason, appPid: appPid(), foreground: foreground() });
  await connectWebView();
}
async function evaluate(expression, retry = true) {
  if (retry && cdp && cdp.ws.readyState !== WebSocket.OPEN) await reconnect('DevTools socket closed');
  const r = await cdp.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (r.error) {
    if (retry && /socket (closed|not open)/.test(r.error.message)) {
      await reconnect(r.error.message);
      return evaluate(expression, false);
    }
    throw new Error(r.error.message);
  }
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
  adb('logcat', '-c');
  // Installed as a hotel TV would be: the kiosk is the home app, so Android restarts it
  // whenever it is killed or crashes, and Home never leaves it.
  // Since Android 10 the home app is a role; set-home-activity alone does not change it.
  try {
    adb('shell', 'cmd', 'role', 'add-role-holder', 'android.app.role.HOME', PKG);
  } catch (e) {
    console.log(`role add-role-holder failed: ${String(e.message || e).slice(0, 200)}`);
  }
  try {
    adb('shell', 'cmd', 'package', 'set-home-activity', `${PKG}/.MainActivity`);
  } catch {}
  // Hotel installs disable the stock launcher (normally by device management); otherwise
  // Android TV keeps sending Home, and recovery after a crash, to it.
  let launcherDisabled = null;
  try {
    launcherDisabled = adb('shell', 'pm', 'disable-user', '--user', '0', 'com.google.android.tvlauncher').trim();
  } catch (e) {
    launcherDisabled = `failed: ${String(e.message || e).slice(0, 120)}`;
  }
  const settle = await waitForPlayServicesToSettle();
  launch();
  await connectWebView();
  record('EMU-WEBVIEW', true, { browser: cdp.version.Browser, userAgent: cdp.version['User-Agent'], playServices: settle });
  const homeRole = adb('shell', 'cmd', 'role', 'get-role-holders', 'android.app.role.HOME').trim();
  const home = adb('shell', 'cmd', 'package', 'resolve-activity', '--brief', '-c', 'android.intent.category.HOME', '-a', 'android.intent.action.MAIN');
  record('EMU-KIOSK-IS-HOME', home.includes(`${PKG}/`), { homeRole, launcherDisabled, resolvedHome: home.trim().split('\n').pop() });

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

  // If Android kills the kiosk before it has stored its token, it comes back with a new
  // code; staff would enter that one, so the harness does the same (recorded as a reclaim).
  let onTv = await waitFor(`location.pathname === '/tv/${room.body.id}' && document.body.innerText.includes('Emulator')`, 45000);
  const reclaims = [];
  for (let i = 0; i < 2 && !onTv; i += 1) {
    const newCode = await waitFor(
      `(() => { const t = document.querySelector('.font-mono')?.textContent?.trim(); return location.pathname === '/pair' && t && /^[A-Z2-9]{3}-[A-Z2-9]{3}$/.test(t) ? t : null; })()`,
      30000
    );
    if (!newCode) break;
    const again = await api('POST', '/api/admin/pairing/claim', admin, { code: newCode, roomId: room.body.id });
    reclaims.push({ status: again.status });
    onTv = await waitFor(`location.pathname === '/tv/${room.body.id}' && document.body.innerText.includes('Emulator')`, 45000);
  }
  record('EMU-PAIRED-TV-PAGE', Boolean(onTv), { href: await evaluate('location.href'), reclaims, restartsSoFar: restarts.length });
  await sleep(2500);
  screenshot('emu-02-tv-welcome.png');

  // ---- remote keys through Android's input stack ----
  // One attempt counts only if the kiosk process stayed the same from first key to last.
  // If Android kills the app mid-sequence (seen on fresh emulator boots, when Play services
  // restarts and takes the WebView's font provider with it), the kill is recorded, the
  // kiosk (the HOME app) comes back on its own, and the sequence is run again.
  const state = () =>
    evaluate(`({
      guide: !!document.querySelector('[role="dialog"][aria-label="Guest Guide"]'),
      focused: document.querySelector('[data-testid^="guide-card-"][data-focused="true"]')?.getAttribute('data-testid') ?? null,
      detail: !!document.querySelector('[data-testid="guide-detail"]'),
      detailTitle: document.querySelector('[data-testid="guide-detail"]')?.getAttribute('aria-label') ?? null,
    })`);
  const onRoomPage = `location.pathname === '/tv/${room.body.id}' && document.body.innerText.includes('Emulator')`;
  async function reattach() {
    await reconnect('process changed during remote-key run');
    return waitFor(onRoomPage, 45000);
  }
  const attempts = [];
  let dpadPass = false;
  for (let attempt = 1; attempt <= 3 && !dpadPass; attempt += 1) {
    const pidBefore = appPid();
    const steps = {};
    let focusedTitle = null;
    let error = null;
    try {
      await key('KEYCODE_DPAD_DOWN');
      steps.open = await state();
      await key('KEYCODE_DPAD_DOWN');
      steps.intoGrid = await state();
      await key('KEYCODE_DPAD_RIGHT');
      steps.right = await state();
      focusedTitle = await evaluate(`document.querySelector('[data-testid^="guide-card-"][data-focused="true"] h3')?.textContent ?? null`);
      await key('KEYCODE_DPAD_CENTER');
      steps.ok = await state();
      screenshot('emu-03-guide-detail.png');
      await key('KEYCODE_BACK');
      steps.back1 = await state();
      await key('KEYCODE_BACK');
      steps.back2 = await state();
    } catch (e) {
      error = String(e?.message || e);
    }
    const pidAfter = appPid();
    const sameProcess = Boolean(pidBefore) && pidBefore === pidAfter;
    const ok =
      !error &&
      sameProcess &&
      steps.open.guide &&
      Boolean(steps.intoGrid.focused) &&
      Boolean(steps.right.focused) &&
      steps.right.focused !== steps.intoGrid.focused &&
      steps.ok.detail &&
      Boolean(focusedTitle) &&
      steps.ok.detailTitle === focusedTitle &&
      !steps.back1.detail &&
      steps.back1.guide &&
      !steps.back2.guide &&
      foreground()?.startsWith(PKG);
    attempts.push({ attempt, pidBefore, pidAfter, sameProcess, error, steps, focusedTitle, killedBySystem: systemKills() });
    dpadPass = Boolean(ok);
    if (!dpadPass && !sameProcess) await reattach();
    else if (!dpadPass) break; // same process and still wrong: a real failure, do not retry
  }
  record('EMU-DPAD-GUIDE', dpadPass, { attempts });

  // ---- kiosk stays on its server ----
  await evaluate(`location.href = 'https://example.com/'; true`);
  await sleep(3000);
  const afterNav = await evaluate('location.href');
  record('EMU-NAV-LOCK', afterNav.startsWith(`http://10.0.2.2:3001/tv/${room.body.id}`), { afterNav });

  // ---- checkout wipe of streaming-app logins (device owner; CI asks for it when the image allows it) ----
  // The bridge must return true only when it asked Android to clear at least one installed
  // streaming app, and false when none is installed. Netflix / Prime are not on the emulator
  // image, so a cleared real login is not shown here (BLOCKED: needs a real box and accounts).
  {
    const adbOut = (...args) => {
      try {
        return adb(...args);
      } catch (e) {
        return String(e?.stdout || '');
      }
    };
    const owners = adbOut('shell', 'dpm', 'list-owners').replace(/\r/g, '');
    const deviceOwner = owners.includes(PKG);
    const adminFeature = adbOut('shell', 'pm', 'list', 'features').includes('feature:android.software.device_admin');
    const streaming = ['com.netflix.ninja', 'com.google.android.youtube.tv', 'com.amazon.amazonvideo.livingroom'];
    // `pm path` exits non-zero for a package that is not installed.
    const isInstalled = (p) => {
      return adbOut('shell', 'pm', 'path', p).includes('package:');
    };
    const installed = streaming.filter(isInstalled);
    adb('logcat', '-c');
    const returned = await evaluate(
      `typeof AndroidBridge?.clearStreamingAppData === 'function' ? AndroidBridge.clearStreamingAppData() : 'missing'`
    );
    await sleep(4000);
    const callbacks = adbOut('logcat', '-d', '-s', 'SmartHotelKiosk:*')
      .split('\n')
      .filter((l) => l.includes('clearApplicationUserData'));
    const cleared = installed.every((p) => callbacks.some((l) => l.includes(`(${p}) succeeded=true`)));
    // Without the device-admin feature Android allows no device owner: the bridge must then say
    // false (nothing cleared) rather than claim success. With it, CI provisions device owner.
    const pass = adminFeature
      ? deviceOwner && (installed.length ? returned === true && cleared : returned === false)
      : !deviceOwner && returned === false;
    record('EMU-DEVICE-OWNER-WIPE', pass, { adminFeature, owners: owners.trim(), installed, returned, callbacks });
  }

  // ---- TV is reported online to the server ----
  const health = await api('GET', '/api/health');
  record('EMU-ONLINE', health.body.activeDisplays >= 1, { activeDisplays: health.body.activeDisplays });

  // ---- Home key: the kiosk is the home screen, so Home keeps the guest on it ----
  await key('KEYCODE_HOME');
  await sleep(1500);
  record('EMU-HOME-KEY', Boolean(foreground()?.startsWith(PKG)) && Boolean(await waitFor(onRoomPage, 15000).catch(() => null)), {
    foreground: foreground(),
  });

  // ---- the kiosk process dies: as the HOME app it comes back by itself on the paired room ----
  const pidCrash = appPid();
  try { cdp.ws.close(); } catch {}
  let killMethod = 'kill -9 (adb root)';
  try {
    adb('root');
    await sleep(3000);
    adb('wait-for-device');
    adb('shell', 'kill', '-9', pidCrash);
  } catch {
    killMethod = 'am crash';
    adb('shell', 'am', 'crash', PKG);
  }
  const recoverDeadline = Date.now() + 60000;
  // Read the pid once per check. `am crash` is asynchronous: reading it twice let
  // the old pid pass the first test and `null` the second, which ended the wait
  // the moment the process died, before the system could restart it.
  let pidNow = appPid();
  while (Date.now() < recoverDeadline && (!pidNow || pidNow === pidCrash)) {
    await sleep(1000);
    pidNow = appPid();
  }
  const pidRecovered = pidNow;
  let recovered = false;
  let recoveryError = null;
  if (pidRecovered && pidRecovered !== pidCrash) {
    try {
      await connectWebView(45000);
      recovered = Boolean(await waitFor(onRoomPage, 45000));
    } catch (e) {
      recoveryError = String(e?.message || e);
    }
  }
  record('EMU-CRASH-RECOVERY', recovered, {
    killMethod,
    pidCrash,
    pidRecovered,
    foreground: foreground(),
    recoveryError,
    href: recovered ? await evaluate('location.href') : null,
  });
  screenshot('emu-04-after-crash-recovery.png');

  // ---- app stopped and started again: it reopens the paired room, not the pairing page ----
  try { cdp?.ws.close(); } catch {}
  adb('shell', 'am', 'force-stop', PKG);
  await sleep(1500);
  launch();
  await connectWebView();
  const back = await waitFor(onRoomPage, 45000);
  record('EMU-RELAUNCH-PERSISTS', Boolean(back), { href: await evaluate('location.href') });
  screenshot('emu-05-after-relaunch.png');
} catch (error) {
  record('EMU-EXCEPTION', false, { error: String(error?.stack || error), keyLog, systemKills: systemKills() });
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
console.log(JSON.stringify({ keyLog, restarts, systemKills: systemKills() }));

fs.writeFileSync(path.join(OUT, 'emulator-e2e.json'), JSON.stringify({ results, restarts, systemKills: systemKills() }, null, 2));
const failed = results.filter((r) => !r.pass);
console.log(`emulator e2e: ${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
