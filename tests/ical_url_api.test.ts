/**
 * iCal URL checks through the HTTP API (DEC-036, 2026-12-13): a room's iCal URL must be an
 * http(s) URL when saved, and a sync of a feed that points at an internal address is refused
 * without the server requesting it.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import type { Server } from 'node:http';
import { after, before, describe, it } from 'node:test';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hotel-tv-ical-api-'));
process.env.DB_PATH = path.join(tmpDir, 'ical.db');
process.env.UPLOADS_DIR = path.join(tmpDir, 'uploads');
process.env.JWT_SECRET = 'ical-api-test-jwt-secret-0123456789abcdef01';
process.env.DEFAULT_ADMIN_PASSWORD = 'ical-api-bootstrap-admin-pass';
process.env.NODE_ENV = 'test';
delete process.env.ICAL_ALLOW_PRIVATE_HOSTS;

const { createApp } = await import('../server/index.js');
const db = await import('../server/db.js');

type Json = Record<string, any>;
let server: Server;
let base = '';
let token = '';
let roomId = '';

async function api(method: string, url: string, body?: unknown) {
  const res = await fetch(`${base}${url}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  return { status: res.status, body: (text ? JSON.parse(text) : {}) as Json };
}

describe('iCal URL via the API', () => {
  before(async () => {
    const { app } = createApp();
    server = app.listen(0);
    await new Promise((r) => server.once('listening', r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const login = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'admin@smarthoteltv.com', password: 'ical-api-bootstrap-admin-pass' }),
    });
    token = ((await login.json()) as Json).token;
    const prop = (await api('POST', '/api/admin/properties', { name: 'iCal API Test', type: 'hotel' })).body;
    roomId = (await api('POST', '/api/admin/rooms', { propertyId: prop.id, name: 'iCal Room', roomNumber: 'I-1' })).body.id;
  });

  after(async () => {
    server.closeAllConnections?.();
    await new Promise((r) => server.close(r));
    db.resetDbConnection();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('ICAL-API-a: non-http(s) and malformed iCal URLs are rejected when saved (400); https is accepted', async () => {
    for (const icalUrl of ['file:///etc/passwd', 'gopher://example.com/', 'not a url']) {
      const r = await api('PUT', `/api/admin/rooms/${roomId}/integrations`, { icalUrl });
      assert.equal(r.status, 400, `${icalUrl}: ${JSON.stringify(r.body)}`);
    }
    const ok = await api('PUT', `/api/admin/rooms/${roomId}/integrations`, { icalUrl: 'https://calendar.example/feed.ics' });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.equal(ok.body.icalUrl, 'https://calendar.example/feed.ics');
  });

  it('ICAL-API-b: syncing a feed on an internal address is refused and never requested', async () => {
    const realFetch = globalThis.fetch;
    const outbound: string[] = [];
    // Requests to this test's own server pass through; anything else would be the feed fetch.
    globalThis.fetch = (async (input: any, init?: any) => {
      const url = String(input instanceof Request ? input.url : input);
      if (!url.startsWith(base)) outbound.push(url);
      return realFetch(input, init);
    }) as typeof fetch;
    try {
      for (const icalUrl of ['http://169.254.169.254/latest/meta-data/', 'http://127.0.0.1:9/feed.ics', 'http://[::1]/feed.ics']) {
        assert.equal((await api('PUT', `/api/admin/rooms/${roomId}/integrations`, { icalUrl })).status, 200);
        const sync = await api('POST', `/api/admin/rooms/${roomId}/sync-ical`, {});
        assert.equal(sync.status, 400, `${icalUrl}: ${JSON.stringify(sync.body)}`);
        assert.match(sync.body.error, /public/, icalUrl);
      }
      assert.deepEqual(outbound, [], 'no request left for an internal address');
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});
