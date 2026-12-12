/**
 * Regression tests for the P0 stop-ship fixes (independent audit 2026-12-12).
 * Unit/integration level; the HTTP-level checks live in tests/audit/*.test.ts.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'smart-hotel-tv-p0-'));
process.env.DB_PATH = path.join(tmpDir, 'p0.db');
process.env.UPLOADS_DIR = path.join(tmpDir, 'uploads');
process.env.JWT_SECRET = 'p0-stopship-test-jwt-secret-with-32-plus-chars-4242';
process.env.DEFAULT_ADMIN_PASSWORD = 'p0-bootstrap-admin-pass';

import { validateJwtSecret } from '../server/auth.js';
import {
  addProperty,
  addRoom,
  getDb,
  getRoomById,
  resetDbConnection,
  resolveIntegrationSecret,
  rotateIntegrationSecret,
  updateRoomStay,
  validateAdminPassword,
} from '../server/db.js';
import { processPmsWebhook, syncRoomIcal } from '../server/integrations.js';
import { runCheckoutDeadlineCycle } from '../server/scheduler.js';
import { computeCheckoutDeadline, localDateInZone, parseCheckoutTime } from '../server/time.js';
import {
  __resetWeatherCache,
  __setWeatherFetch,
  getWeatherForecast,
  parseMetForecast,
} from '../server/weather.js';
import type { Stay } from '../server/types.js';

function metSeries(points: Array<[string, number, string?]>) {
  return {
    properties: {
      timeseries: points.map(([time, temp, symbol]) => ({
        time,
        data: {
          instant: { details: { air_temperature: temp } },
          next_1_hours: symbol ? { summary: { symbol_code: symbol } } : undefined,
        },
      })),
    },
  };
}

function shiftDate(dateStr: string, days: number): string {
  const d = new Date(`${dateStr}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function personalisedStay(name: string, checkIn: string, checkOut: string, extra: Partial<Stay> = {}): Stay {
  return {
    guestName: name,
    checkIn,
    checkOut,
    checkoutTime: '11:00 AM',
    customWelcomeNote: `Private note for ${name}`,
    status: 'active',
    modeOverride: 'auto',
    occasion: { enabled: true, type: 'birthday', headline: `Happy Birthday, ${name}`, message: 'Cake at 8' },
    ...extra,
  };
}

describe('P0 stop-ship regressions', () => {
  before(() => {
    getDb();
  });
  after(() => {
    __setWeatherFetch(null);
    resetDbConnection();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  // ---------- AUD-014 / AUD-035 weather ----------
  it('AUD-035: buckets forecast days by the property timezone, not UTC', () => {
    // 23:30Z on Jan 10 is already Jan 11 in Lagos (UTC+1)
    const json = metSeries([
      ['2030-01-10T12:00:00Z', 30, 'clearsky_day'],
      ['2030-01-10T23:30:00Z', 10, 'rain'],
      ['2030-01-11T12:00:00Z', 28, 'cloudy'],
      ['2030-01-12T12:00:00Z', 27, 'fair_day'],
    ]);
    const lagos = parseMetForecast(json, 'Lagos', 'Africa/Lagos', new Date('2030-01-10T12:00:00Z'));
    assert.equal(lagos.status, 'live');
    assert.deepEqual(lagos.days.map((d) => d.date), ['2030-01-10', '2030-01-11', '2030-01-12']);
    assert.equal(lagos.days[0].low, 30, 'the 23:30Z reading belongs to the next local day');
    assert.equal(lagos.days[1].low, 10);
    const utc = parseMetForecast(json, 'X', 'UTC', new Date('2030-01-10T12:00:00Z'));
    assert.equal(utc.days[0].low, 10, 'in UTC the same reading stays on Jan 10');
  });

  it('AUD-014: never fabricates weather; stale data keeps its original fetch time', async () => {
    __resetWeatherCache();
    __setWeatherFetch(async () => {
      throw new Error('offline');
    });
    const none = await getWeatherForecast(1, 2, 'Nowhere', 'UTC');
    assert.equal(none.status, 'unavailable');
    assert.equal(none.currentTemp, null);
    assert.equal(none.days.length, 0);

    __resetWeatherCache();
    const now = new Date();
    __setWeatherFetch(async () =>
      new Response(JSON.stringify(metSeries([[now.toISOString(), 21.4, 'cloudy']])), { status: 200 })
    );
    const live = await getWeatherForecast(1, 2, 'Somewhere', 'UTC');
    assert.equal(live.status, 'live');
    assert.equal(live.currentTemp, 21);
    assert.equal(live.provider, 'MET Norway');

    // Expire the live cache but keep last-good, then fail the refresh
    __setWeatherFetch(async () => new Response('busy', { status: 503 }));
    const realNow = Date.now;
    Date.now = () => realNow() + 31 * 60 * 1000;
    try {
      const stale = await getWeatherForecast(1, 2, 'Somewhere', 'UTC');
      assert.equal(stale.status, 'stale');
      assert.equal(stale.currentTemp, 21);
      assert.equal(stale.updatedAt, live.updatedAt, 'stale data must keep its real fetch time');
    } finally {
      Date.now = realNow;
      __setWeatherFetch(null);
      __resetWeatherCache();
    }
  });

  // ---------- AUD-021 checkout deadline ----------
  it('AUD-021: computes the checkout deadline in the property timezone (incl. DST)', () => {
    assert.equal(parseCheckoutTime('11:00 AM'), 660);
    assert.equal(parseCheckoutTime('12:30 pm'), 750);
    assert.equal(parseCheckoutTime('12 AM'), 0);
    assert.equal(parseCheckoutTime('23:15'), 1395);
    assert.equal(parseCheckoutTime('25:00'), null);
    assert.equal(
      computeCheckoutDeadline('2026-12-12', '11:00 AM', 'Africa/Lagos')?.toISOString(),
      '2026-12-12T10:00:00.000Z'
    );
    assert.equal(
      computeCheckoutDeadline('2026-07-01', '11:00 AM', 'America/New_York')?.toISOString(),
      '2026-07-01T15:00:00.000Z'
    );
    assert.equal(
      computeCheckoutDeadline('2026-12-01', '11:00 AM', 'America/New_York')?.toISOString(),
      '2026-12-01T16:00:00.000Z'
    );
    // Missing time falls back to the property default
    assert.equal(
      computeCheckoutDeadline('2026-12-12', '', 'UTC', '12:00 PM')?.toISOString(),
      '2026-12-12T12:00:00.000Z'
    );
  });

  it('AUD-022: deadline purge removes expired stays even with a manual mode override', async () => {
    const prop = addProperty({ name: 'Deadline Hotel', type: 'hotel' });
    const room = addRoom(prop.id, 'Room 1', '1')!;
    updateRoomStay(room.id, personalisedStay('Expired', '2020-01-01', '2020-01-03', { modeOverride: 'welcome' }));
    const pushed: string[] = [];
    const res = await runCheckoutDeadlineCycle(async (id) => {
      pushed.push(id);
    }, 'test');
    assert.ok(res.purgedRooms.includes(room.id));
    assert.ok(pushed.includes(room.id), 'connected TVs are told immediately');
    assert.equal(getRoomById(room.id)!.stay, null);
  });

  // ---------- AUD-012 iCal turnover ----------
  it('AUD-012: a new iCal booking never inherits the previous guest name, note, occasion or token', async () => {
    const prop = addProperty({ name: 'iCal Turnover', type: 'shortlet' });
    const room = addRoom(prop.id, 'Flat 2', '2')!;
    const today = localDateInZone(new Date(), prop.timezone);
    const ics = (uid: string, summary: string) =>
      [
        'BEGIN:VCALENDAR',
        'BEGIN:VEVENT',
        `UID:${uid}`,
        `DTSTART;VALUE=DATE:${shiftDate(today, -1).replace(/-/g, '')}`,
        `DTEND;VALUE=DATE:${shiftDate(today, 2).replace(/-/g, '')}`,
        `SUMMARY:${summary}`,
        'END:VEVENT',
        'END:VCALENDAR',
      ].join('\r\n');

    await syncRoomIcal(room.id, 'test', ics('booking-A', 'Reserved - Alice'));
    const a = getRoomById(room.id)!;
    updateRoomStay(room.id, { ...a.stay!, customWelcomeNote: 'Alice private note', occasion: { enabled: true, type: 'birthday', headline: 'Happy Birthday, Alice', message: 'x' } });
    const tokenA = getRoomById(room.id)!.stay!.guestToken;

    // Same booking re-synced: personalisation and token kept
    await syncRoomIcal(room.id, 'test', ics('booking-A', 'Reserved - Alice'));
    const same = getRoomById(room.id)!.stay!;
    assert.equal(same.customWelcomeNote, 'Alice private note');
    assert.equal(same.guestToken, tokenA);

    // Generic summary on a NEW booking (Airbnb "Reserved"): must not reuse Alice's name
    await syncRoomIcal(room.id, 'test', ics('booking-B', 'Reserved'));
    const b = getRoomById(room.id)!.stay!;
    assert.equal(b.guestName, 'Valued Guest');
    assert.equal(b.customWelcomeNote, undefined);
    assert.equal(b.occasion.enabled, false);
    assert.notEqual(b.guestToken, tokenA);
  });

  // ---------- AUD-013 PMS turnover ----------
  it('AUD-013: a PMS check_in for a new guest starts from scratch; update_stay merges', () => {
    const prop = addProperty({ name: 'PMS Turnover', type: 'hotel' });
    const room = addRoom(prop.id, 'Room 9', '9')!;
    updateRoomStay(room.id, personalisedStay('Bola', '2030-02-01', '2030-02-04'));
    const oldToken = getRoomById(room.id)!.stay!.guestToken;

    const r1 = processPmsWebhook(
      { event: 'check_in', roomId: room.id, bookingId: 'NEW-1', guestName: 'Chidi', checkIn: '2030-02-04', checkOut: '2030-02-06' },
      prop.id
    );
    assert.equal(r1.room.stay!.guestName, 'Chidi');
    assert.equal(r1.room.stay!.customWelcomeNote, undefined);
    assert.equal(r1.room.stay!.occasion.enabled, false);
    assert.notEqual(r1.room.stay!.guestToken, oldToken);

    const r2 = processPmsWebhook(
      { event: 'update_stay', roomId: room.id, customWelcomeNote: 'Late checkout approved', checkOut: '2030-02-07' },
      prop.id
    );
    assert.equal(r2.room.stay!.guestName, 'Chidi');
    assert.equal(r2.room.stay!.customWelcomeNote, 'Late checkout approved');
    assert.equal(r2.room.stay!.checkOut, '2030-02-07');
    assert.equal(r2.room.stay!.guestToken, r1.room.stay!.guestToken, 'same booking keeps its token');
  });

  it('updateRoomStay ignores client-supplied guest tokens and rotates on a new guest', () => {
    const prop = addProperty({ name: 'Token Hotel', type: 'hotel' });
    const room = addRoom(prop.id, 'Room 3', '3')!;
    updateRoomStay(room.id, personalisedStay('Dayo', '2030-03-01', '2030-03-03', { guestToken: 'attacker-chosen' }));
    const t1 = getRoomById(room.id)!.stay!.guestToken!;
    assert.notEqual(t1, 'attacker-chosen');
    updateRoomStay(room.id, personalisedStay('Efe', '2030-03-03', '2030-03-05'));
    assert.notEqual(getRoomById(room.id)!.stay!.guestToken, t1);
  });

  // ---------- AUD-003 PMS secrets ----------
  it('AUD-003: per-property PMS secrets are hashed, resolve to one property and rotate', () => {
    const p1 = addProperty({ name: 'Secret One', type: 'hotel' });
    const p2 = addProperty({ name: 'Secret Two', type: 'hotel' });
    const s1 = rotateIntegrationSecret(p1.id, 'test').secret;
    const s2 = rotateIntegrationSecret(p2.id, 'test').secret;
    assert.equal(resolveIntegrationSecret(s1), p1.id);
    assert.equal(resolveIntegrationSecret(s2), p2.id);
    assert.equal(resolveIntegrationSecret('demo-pms-secret'), null);
    const stored = getDb().prepare('SELECT secret_hash FROM integration_secrets').all() as Array<{ secret_hash: string }>;
    assert.ok(stored.every((r) => r.secret_hash !== s1 && r.secret_hash !== s2), 'plaintext never stored');
    const s1b = rotateIntegrationSecret(p1.id, 'test').secret;
    assert.equal(resolveIntegrationSecret(s1), null, 'old secret stops working after rotation');
    assert.equal(resolveIntegrationSecret(s1b), p1.id);
  });

  // ---------- AUD-023 / AUD-028 credentials ----------
  it('AUD-023/028: rejects published default passwords and placeholder JWT secrets', () => {
    assert.ok(validateAdminPassword('admin123', false));
    assert.ok(validateAdminPassword('ChangeMeNow123!', true));
    assert.ok(validateAdminPassword('short-pw', true));
    assert.equal(validateAdminPassword('a-long-unique-passphrase', true), null);
    assert.ok(validateJwtSecret('change-me-to-a-32-char-production-secret', true));
    assert.ok(validateJwtSecret('replace-with-32-plus-character-random-secret', true));
    assert.ok(validateJwtSecret('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', true));
    assert.equal(validateJwtSecret('9f2c4e1a7b3d8e6f0a1b2c3d4e5f60718293a4b5c6d7e8f9', true), null);
  });
});
