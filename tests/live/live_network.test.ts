/**
 * Live-network checks (REQ-009, REQ-038). They call real public services, so they run only
 * with LIVE_NETWORK=1 — in CI, where the runner has internet access. Locally they are skipped.
 *
 *  LIVE-WEATHER-*: the server's MET Norway client against api.met.no, compared with MET's
 *                  own raw response for the same coordinates.
 *  LIVE-ICAL-*:    the server's iCal sync against a real public calendar feed, and the
 *                  SSRF guard against a real public DNS name that resolves to loopback.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';

const LIVE = process.env.LIVE_NETWORK === '1';
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hotel-tv-live-'));
process.env.DB_PATH = path.join(tmpDir, 'live.db');
process.env.UPLOADS_DIR = path.join(tmpDir, 'uploads');
process.env.JWT_SECRET = 'live-network-test-jwt-secret-0123456789abcdef';
process.env.DEFAULT_ADMIN_PASSWORD = 'live-bootstrap-admin-pass';
process.env.NODE_ENV = 'test';
delete process.env.ICAL_ALLOW_PRIVATE_HOSTS;

const { getWeatherForecast } = await import('../../server/weather.js');
const db = await import('../../server/db.js');
const { syncRoomIcal, fetchPublicFeed, parseIcalEvents, assertPublicFeedUrl } = await import('../../server/integrations.js');

const UA = process.env.WEATHER_USER_AGENT || 'SmartHotelTV/1.0 (+https://github.com/KusuConsult-NG/Hotel)';
const evidence: Record<string, unknown> = {};
after(() => {
  if (process.env.LIVE_EVIDENCE) fs.writeFileSync(process.env.LIVE_EVIDENCE, JSON.stringify(evidence, null, 2));
  db.resetDbConnection();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

const PLACES = [
  { label: 'Plateau State', lat: 9.8965, lon: 8.8583, tz: 'Africa/Lagos' },
  { label: 'Oslo', lat: 59.9139, lon: 10.7522, tz: 'Europe/Oslo' },
];

describe('Live network (REQ-009 / REQ-038)', { skip: !LIVE && 'set LIVE_NETWORK=1 (needs internet)' }, () => {
  for (const place of PLACES) {
    it(`LIVE-WEATHER-${place.label}: live MET Norway data matching MET's raw response`, async () => {
      const t0 = Date.now();
      const w = await getWeatherForecast(place.lat, place.lon, place.label, place.tz);
      const raw = (await (
        await fetch(`https://api.met.no/weatherapi/locationforecast/2.0/compact?lat=${place.lat.toFixed(4)}&lon=${place.lon.toFixed(4)}`, {
          headers: { 'User-Agent': UA },
        })
      ).json()) as any;
      const series = raw.properties.timeseries as any[];
      const rawNow = series[0].data.instant.details.air_temperature as number;
      evidence[`weather-${place.label}`] = {
        app: w,
        metRaw: { updated_at: raw.properties.meta.updated_at, firstTime: series[0].time, airTemperature: rawNow, entries: series.length },
      };

      assert.equal(w.status, 'live', `status ${w.status} (${w.error ?? ''})`);
      assert.equal(w.provider, 'MET Norway');
      assert.equal(w.locationLabel, place.label);
      assert.ok(w.updatedAt && Math.abs(Date.parse(w.updatedAt) - t0) < 60_000, 'fetched just now');
      assert.equal(typeof w.currentTemp, 'number');
      assert.ok(w.currentTemp! > -60 && w.currentTemp! < 60);
      assert.ok(Math.abs(w.currentTemp! - rawNow) <= 1, `app ${w.currentTemp} vs MET ${rawNow}`);
      assert.equal(w.days.length, 3, 'three forecast days');
      assert.equal(w.days[0].label, 'Today');
      const today = new Intl.DateTimeFormat('en-CA', { timeZone: place.tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
      assert.equal(w.days[0].date, today, 'days are property-timezone days');
      for (const d of w.days) assert.ok(d.high >= d.low, JSON.stringify(d));
      // Day highs/lows come from MET's own values for that local date.
      const todays = series
        .filter((e) => new Intl.DateTimeFormat('en-CA', { timeZone: place.tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(e.time)) === w.days[1].date)
        .map((e) => e.data.instant.details.air_temperature as number);
      assert.ok(todays.length > 0);
      assert.ok(Math.abs(w.days[1].high - Math.max(...todays)) <= 1, `tomorrow high ${w.days[1].high} vs MET ${Math.max(...todays)}`);

      const again = await getWeatherForecast(place.lat, place.lon, place.label, place.tz);
      assert.equal(again.updatedAt, w.updatedAt, 'served from cache, not refetched');
    });
  }

  const FEEDS = [
    'https://calendar.google.com/calendar/ical/en.usa%23holiday%40group.v.calendar.google.com/public/basic.ics',
    'https://calendar.google.com/calendar/ical/en.uk%23holiday%40group.v.calendar.google.com/public/basic.ics',
  ];

  it('LIVE-ICAL-FEED: a real public iCal feed is fetched through the guard, parsed and synced into a room', async () => {
    let feed = '';
    let text = '';
    const errors: string[] = [];
    for (const url of FEEDS) {
      try {
        text = await fetchPublicFeed(url, 15000);
        feed = url;
        break;
      } catch (err) {
        errors.push(`${url}: ${String(err)}`);
      }
    }
    assert.ok(feed, `no feed reachable: ${errors.join(' | ')}`);
    const events = parseIcalEvents(text);
    assert.ok(events.length > 5, `${events.length} events`);
    for (const ev of events.slice(0, 20)) {
      assert.match(ev.checkIn, /^\d{4}-\d{2}-\d{2}$/);
      assert.match(ev.checkOut, /^\d{4}-\d{2}-\d{2}$/);
      assert.ok(ev.checkOut >= ev.checkIn);
    }

    const prop = db.addProperty({ name: 'Live iCal', type: 'shortlet' } as any);
    const room = db.addRoom(prop.id, 'Live Room', 'L1')!;
    db.updateRoomIntegrations(room.id, { icalUrl: feed } as any);
    const result = await syncRoomIcal(room.id, 'live-test');
    const latest = db.getRoomById(room.id)!;
    evidence.ical = { feed, bytes: text.length, parsedEvents: events.length, sample: events.slice(0, 3), sync: { totalEvents: result.totalEvents, statusMessage: result.statusMessage, lastIcalSyncAt: latest.lastIcalSyncAt } };
    assert.equal(result.totalEvents, events.length);
    assert.ok(latest.lastIcalSyncAt);
    assert.equal(latest.lastIcalSyncStatus, result.statusMessage);
  });

  it('LIVE-ICAL-SSRF: a real public DNS name that resolves to loopback is refused', async () => {
    // localtest.me is a public DNS name whose records point at 127.0.0.1.
    await assert.rejects(assertPublicFeedUrl('http://localtest.me:3001/api/health'), /public/);
    await assert.rejects(fetchPublicFeed('http://169.254.169.254/latest/meta-data/'), /public/);
    evidence.ssrf = { localtestMe: 'refused', metadataIp: 'refused' };
  });
});
