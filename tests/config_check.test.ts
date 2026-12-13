/**
 * Production settings (2026-12-13): TRUST_PROXY parsing, the start-up warnings, and the login
 * lockout behind a proxy. Requests carry X-Forwarded-For as a proxy would add it.
 *  - CONFIG-a: TRUST_PROXY values; `true` is refused because any client could forge its address.
 *  - CONFIG-b: production warnings for a missing WEATHER_USER_AGENT / TRUST_PROXY and for
 *    ICAL_ALLOW_PRIVATE_HOSTS=1; none outside production or once set.
 *  - CONFIG-c: without TRUST_PROXY, one visitor's failed logins lock out a second visitor behind
 *    the same proxy (the problem); with TRUST_PROXY=1 only the first visitor is locked out.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import type { Server } from 'node:http';
import { describe, it } from 'node:test';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hotel-tv-config-'));
process.env.DB_PATH = path.join(tmpDir, 'config.db');
process.env.UPLOADS_DIR = path.join(tmpDir, 'uploads');
process.env.JWT_SECRET = 'config-test-jwt-secret-0123456789abcdef0123';
process.env.DEFAULT_ADMIN_PASSWORD = 'config-bootstrap-admin-pass';
process.env.NODE_ENV = 'test';
delete process.env.TRUST_PROXY;

const { productionConfigWarnings, trustProxySetting } = await import('../server/config-check.js');
const { createApp } = await import('../server/index.js');

describe('production settings', () => {
  it('CONFIG-a: TRUST_PROXY values', () => {
    assert.equal(trustProxySetting({}), false);
    assert.equal(trustProxySetting({ TRUST_PROXY: '0' }), false);
    assert.equal(trustProxySetting({ TRUST_PROXY: 'false' }), false);
    assert.equal(trustProxySetting({ TRUST_PROXY: '1' }), 1);
    assert.equal(trustProxySetting({ TRUST_PROXY: '2' }), 2);
    assert.equal(trustProxySetting({ TRUST_PROXY: 'loopback, 10.0.0.0/8' }), 'loopback,10.0.0.0/8');
    assert.throws(() => trustProxySetting({ TRUST_PROXY: 'true' }), /forge/);
  });

  it('CONFIG-b: start-up warnings in production only', () => {
    assert.deepEqual(productionConfigWarnings({ NODE_ENV: 'development' }), []);
    const bare = productionConfigWarnings({ NODE_ENV: 'production' });
    assert.equal(bare.length, 2);
    assert.ok(bare.some((w) => w.startsWith('WEATHER_USER_AGENT')));
    assert.ok(bare.some((w) => w.startsWith('TRUST_PROXY')));
    assert.deepEqual(
      productionConfigWarnings({ NODE_ENV: 'production', WEATHER_USER_AGENT: 'TestHotelTV/1.0 ops@example.test', TRUST_PROXY: '1' }),
      []
    );
    const risky = productionConfigWarnings({ NODE_ENV: 'production', WEATHER_USER_AGENT: 'x', TRUST_PROXY: '1', ICAL_ALLOW_PRIVATE_HOSTS: '1' });
    assert.equal(risky.length, 1);
    assert.match(risky[0], /ICAL_ALLOW_PRIVATE_HOSTS/);
  });

  async function lockoutBehindProxy(trustProxy: string | undefined) {
    if (trustProxy === undefined) delete process.env.TRUST_PROXY;
    else process.env.TRUST_PROXY = trustProxy;
    const { app } = createApp();
    const server: Server = app.listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const login = async (visitor: string, password: string) =>
      (
        await fetch(`${base}/api/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': visitor },
          body: JSON.stringify({ email: `nobody-${trustProxy ?? 'unset'}@example.test`, password }),
        })
      ).status;
    try {
      // Unique visitor addresses per run: the failure counter lives for the whole process.
      const prefix = trustProxy === undefined ? '198.51.100' : '203.0.113';
      const statuses: number[] = [];
      for (let i = 0; i < 12; i++) statuses.push(await login(`${prefix}.10`, 'wrong-password'));
      const other = await login(`${prefix}.20`, 'wrong-password');
      return { firstVisitorLast: statuses[statuses.length - 1], otherVisitor: other };
    } finally {
      server.close();
      delete process.env.TRUST_PROXY;
    }
  }

  it('CONFIG-c: login lockout behind a proxy, with and without TRUST_PROXY', async () => {
    const unset = await lockoutBehindProxy(undefined);
    assert.equal(unset.firstVisitorLast, 429);
    assert.equal(unset.otherVisitor, 429, 'without TRUST_PROXY everyone behind the proxy shares one counter');

    const trusted = await lockoutBehindProxy('1');
    assert.equal(trusted.firstVisitorLast, 429);
    assert.equal(trusted.otherVisitor, 401, 'with TRUST_PROXY=1 a second visitor is not locked out');
  });
});
