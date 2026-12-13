#!/usr/bin/env node
/**
 * Docker production smoke checks (REQ-045). Driven by tests/deploy/docker-smoke.sh against a
 * container built from the repository Dockerfile and started with NODE_ENV=production.
 *
 *   PHASE=setup   create a property, room, checked-in stay, paired TV and an uploaded image;
 *                 writes the ids and device token to STATE_FILE.
 *   PHASE=verify  after `docker restart`: the same data, media and device token still work.
 *
 * Env: BASE, ADMIN_EMAIL, ADMIN_PASSWORD, PHASE, STATE_FILE, OUT (JSON results file).
 */
import fs from 'node:fs';

const BASE = process.env.BASE || 'http://localhost:3001';
const PHASE = process.env.PHASE || 'setup';
const STATE_FILE = process.env.STATE_FILE;
const OUT = process.env.OUT;
const { ADMIN_EMAIL, ADMIN_PASSWORD } = process.env;
if (!STATE_FILE || !ADMIN_EMAIL || !ADMIN_PASSWORD) throw new Error('STATE_FILE, ADMIN_EMAIL and ADMIN_PASSWORD are required');

const results = [];
function record(id, pass, detail) {
  results.push({ id, pass, detail });
  console.log(JSON.stringify({ id, pass, detail }));
}

async function api(method, url, { token, body, headers = {} } = {}) {
  const res = await fetch(`${BASE}${url}`, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...headers,
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = {};
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    json = { raw: text.slice(0, 200) };
  }
  return { status: res.status, body: json, text, headers: res.headers };
}

const SEED_WORDS = ['Olabisi', 'Sharon', 'smartcribs', 'sweetandsour'];
const day = (offset) => new Date(Date.now() + offset * 864e5).toISOString().slice(0, 10);
// 1x1 PNG; the server re-encodes it with sharp, which proves the native module works in the image.
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64'
);

async function login() {
  const res = await api('POST', '/api/auth/login', { body: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD } });
  return res;
}

try {
  const health = await api('GET', '/api/health');
  record(`${PHASE}:health`, health.status === 200 && health.body.ok === true, { status: health.status });

  const auth = await login();
  record(`${PHASE}:admin-login`, auth.status === 200 && Boolean(auth.body.token), { status: auth.status });
  const token = auth.body.token;

  if (PHASE === 'setup') {
    const devLogin = await api('POST', '/api/auth/login', { body: { email: 'dev-admin@demo.local', password: 'dev-admin-pass-123' } });
    record('setup:no-dev-seed-account', devLogin.status === 401, { status: devLogin.status });

    const state = await api('GET', '/api/state', { token });
    const leaked = SEED_WORDS.filter((w) => state.text.toLowerCase().includes(w.toLowerCase()));
    record('setup:no-seed-data', state.status === 200 && leaked.length === 0, { status: state.status, leaked });

    for (const path of ['/', '/admin', '/tv/some-room', '/pair']) {
      const page = await fetch(`${BASE}${path}`);
      const html = await page.text();
      record(`setup:spa ${path}`, page.status === 200 && html.includes('<div id="root">'), { status: page.status });
    }
    const index = await (await fetch(`${BASE}/`)).text();
    const cssHref = index.match(/href="(\/assets\/[^"]+\.css)"/)?.[1];
    const css = cssHref ? await (await fetch(`${BASE}${cssHref}`)).text() : '';
    const fontHref = css.match(/url\((\/assets\/[^)]+\.woff2)\)/)?.[1];
    const font = fontHref ? await fetch(`${BASE}${fontHref}`) : null;
    record('setup:self-hosted-fonts', Boolean(font && font.status === 200) && !index.includes('fonts.googleapis.com'), {
      cssHref,
      fontHref,
      fontStatus: font?.status,
    });

    const prop = await api('POST', '/api/admin/properties', { token, body: { name: `Docker Smoke ${Date.now()}`, type: 'hotel' } });
    const room = await api('POST', '/api/admin/rooms', { token, body: { propertyId: prop.body.id, name: 'Smoke Suite', roomNumber: 'D-101' } });
    const guest = await api('POST', '/api/admin/guests', {
      token,
      body: { propertyId: prop.body.id, firstName: 'Docker', lastName: 'Smoke', email: 'docker.smoke@example.test' },
    });
    const reservation = await api('POST', '/api/admin/reservations', {
      token,
      body: { roomId: room.body.id, guestId: guest.body.id, checkInDate: day(0), checkOutDate: day(2) },
    });
    const checkIn = await api('POST', `/api/admin/reservations/${reservation.body.id}/checkin`, { token });
    record('setup:create-data', [prop, room, guest, reservation].every((r) => r.status === 201 || r.status === 200) && checkIn.status === 200, {
      property: prop.status,
      room: room.status,
      guest: guest.status,
      reservation: reservation.status,
      checkIn: checkIn.status,
      checkInError: checkIn.body.error,
    });

    const init = await api('POST', '/api/pairing/init');
    const claim = await api('POST', '/api/admin/pairing/claim', { token, body: { code: init.body.code, roomId: room.body.id } });
    const deviceToken = claim.body.session?.deviceToken;
    const tv = await api('GET', `/api/tv/${room.body.id}`, { headers: { 'x-device-token': deviceToken || '' } });
    record('setup:paired-tv-shows-guest', claim.status === 200 && tv.status === 200 && tv.text.includes('Docker'), {
      claim: claim.status,
      tv: tv.status,
    });
    const noToken = await api('GET', `/api/tv/${room.body.id}`);
    record('setup:tv-requires-device-token', noToken.status === 401, { status: noToken.status });

    const form = new FormData();
    form.append('file', new Blob([PNG], { type: 'image/png' }), 'smoke.png');
    form.append('category', 'background');
    form.append('propertyId', prop.body.id);
    const upload = await fetch(`${BASE}/api/admin/upload`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: form });
    const uploaded = await upload.json();
    const media = uploaded.url ? await fetch(`${BASE}${uploaded.url}`) : null;
    record('setup:upload-reencode-serve', upload.status === 200 && media?.status === 200 && (media.headers.get('content-type') || '').startsWith('image/'), {
      upload: upload.status,
      media: media?.status,
      error: uploaded.error,
    });

    fs.writeFileSync(
      STATE_FILE,
      JSON.stringify({ propertyId: prop.body.id, roomId: room.body.id, deviceToken, mediaUrl: uploaded.url }, null, 2)
    );
  } else {
    const saved = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
    const state = await api('GET', '/api/state', { token });
    record('verify:data-persisted', state.status === 200 && state.text.includes(saved.roomId) && state.text.includes(saved.propertyId), {
      status: state.status,
    });
    const tv = await api('GET', `/api/tv/${saved.roomId}`, { headers: { 'x-device-token': saved.deviceToken } });
    record('verify:device-token-survives-restart', tv.status === 200 && tv.text.includes('Docker'), { status: tv.status });
    const media = await fetch(`${BASE}${saved.mediaUrl}`);
    record('verify:media-persisted', media.status === 200, { status: media.status });
  }
} catch (error) {
  record(`${PHASE}:exception`, false, { error: String(error?.stack || error) });
}

if (OUT) fs.writeFileSync(OUT, JSON.stringify(results, null, 2));
const failed = results.filter((r) => !r.pass);
console.log(`${PHASE}: ${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
