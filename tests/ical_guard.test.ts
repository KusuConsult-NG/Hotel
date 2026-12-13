/**
 * iCal feed fetch guard (found while preparing the live iCal check, 2026-12-13): staff-entered
 * feed URLs must not let the server reach internal addresses (SSRF) or download unbounded data.
 */
import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';

delete process.env.ICAL_ALLOW_PRIVATE_HOSTS;
const savedEnv = process.env.NODE_ENV;
process.env.NODE_ENV = 'test';
const { isNonPublicAddress, assertPublicFeedUrl, fetchPublicFeed, ICAL_MAX_BYTES } = await import('../server/integrations.js');

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

describe('iCal fetch guard', () => {
  it('ICAL-GUARD-a: classifies non-public addresses', () => {
    for (const ip of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1', '::1', '::', 'fd00::1', 'fe80::1', '::ffff:127.0.0.1', '::ffff:10.0.0.1']) {
      assert.equal(isNonPublicAddress(ip), true, ip);
    }
    for (const ip of ['8.8.8.8', '93.184.216.34', '172.32.0.1', '100.128.0.1', '2606:4700:4700::1111']) {
      assert.equal(isNonPublicAddress(ip), false, ip);
    }
  });

  it('ICAL-GUARD-b: rejects other schemes, credentials and hosts resolving to private addresses', async () => {
    const lookup = async (host: string) =>
      ({ 'calendar.example': [{ address: '93.184.216.34' }], 'internal.example': [{ address: '10.0.0.5' }], 'mixed.example': [{ address: '93.184.216.34' }, { address: '127.0.0.1' }] })[host] ?? [];
    await assert.rejects(assertPublicFeedUrl('file:///etc/passwd', lookup), /https/);
    await assert.rejects(assertPublicFeedUrl('ftp://calendar.example/a.ics', lookup), /https/);
    await assert.rejects(assertPublicFeedUrl('https://user:pw@calendar.example/a.ics', lookup), /credentials/);
    await assert.rejects(assertPublicFeedUrl('http://169.254.169.254/latest/meta-data/', lookup), /public/);
    await assert.rejects(assertPublicFeedUrl('http://[::1]:3001/api/health', lookup), /public/);
    await assert.rejects(assertPublicFeedUrl('https://internal.example/a.ics', lookup), /public/);
    await assert.rejects(assertPublicFeedUrl('https://mixed.example/a.ics', lookup), /public/, 'any private answer rejects');
    await assert.rejects(assertPublicFeedUrl('https://unknown.example/a.ics', lookup), /public/);
    await assert.rejects(assertPublicFeedUrl('not a url', lookup), /valid URL/);
    assert.equal((await assertPublicFeedUrl('https://calendar.example/a.ics', lookup)).hostname, 'calendar.example');
  });

  it('ICAL-GUARD-c: a redirect to an internal address is refused', async () => {
    const calls: string[] = [];
    globalThis.fetch = (async (input: string | URL) => {
      calls.push(String(input));
      return new Response(null, { status: 302, headers: { location: 'http://169.254.169.254/latest/meta-data/' } });
    }) as typeof fetch;
    await assert.rejects(fetchPublicFeed('https://93.184.216.34/feed.ics'), /public/);
    assert.deepEqual(calls, ['https://93.184.216.34/feed.ics'], 'the internal address is never requested');
  });

  it('ICAL-GUARD-d: oversized feeds are refused, declared or streamed', async () => {
    globalThis.fetch = (async () =>
      new Response('x', { status: 200, headers: { 'content-length': String(ICAL_MAX_BYTES + 1) } })) as typeof fetch;
    await assert.rejects(fetchPublicFeed('https://93.184.216.34/big.ics'), /too large/);

    const chunk = new Uint8Array(256 * 1024).fill(65);
    globalThis.fetch = (async () =>
      new Response(
        new ReadableStream({
          pull(c) {
            c.enqueue(chunk); // never ends: the cap must stop it
          },
        }),
        { status: 200 }
      )) as typeof fetch;
    await assert.rejects(fetchPublicFeed('https://93.184.216.34/endless.ics'), /too large/);

    globalThis.fetch = (async () => new Response('BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n', { status: 200 })) as typeof fetch;
    assert.match(await fetchPublicFeed('https://93.184.216.34/ok.ics'), /BEGIN:VCALENDAR/);
  });

  it('ICAL-GUARD-e: development allows private hosts for local testing', async () => {
    process.env.NODE_ENV = 'development';
    try {
      assert.equal((await assertPublicFeedUrl('http://127.0.0.1:8080/a.ics')).hostname, '127.0.0.1');
    } finally {
      process.env.NODE_ENV = 'test';
    }
  });
});

process.on('exit', () => {
  process.env.NODE_ENV = savedEnv;
});
