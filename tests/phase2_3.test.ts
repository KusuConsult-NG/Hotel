import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'smart-hotel-tv-p23-'));
process.env.DB_PATH = path.join(tmpDir, 'p23.db');
process.env.UPLOADS_DIR = path.join(tmpDir, 'uploads');
process.env.JWT_SECRET = 'phase2-3-test-jwt-secret-with-32-plus-chars-99999';
process.env.DEFAULT_ADMIN_PASSWORD = 'phase2-3-bootstrap-admin-pass';

import {
  addProperty,
  addRoom,
  checkInReservation,
  checkoutAndPurgeRoom,
  createGuest,
  createReservation,
  getDb,
  getRoomById,
  listGuests,
  listProperties,
  listReservations,
  resetDbConnection,
  resolveRoomMode,
  setRoomMaintenance,
} from '../server/db.js';
import { __resetWeatherCache, __setWeatherFetch, getWeatherForecast } from '../server/weather.js';

describe('Phase 2 & 3 — Lifecycle Replacement, Restart Recovery, Maintenance & Android TV', () => {
  before(() => {
    getDb();
  });

  after(() => {
    resetDbConnection();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('REQ-016 & REQ-020: new guest assignment never displays previous guest name or token', () => {
    const prop = addProperty({ name: 'Turnover Hotel', type: 'hotel' });
    const room = addRoom(prop.id, 'Suite 105', '105')!;

    const g1 = createGuest({ propertyId: prop.id, firstName: 'FirstGuest', lastName: 'One' });
    const r1 = createReservation({
      propertyId: prop.id,
      roomId: room.id,
      guestId: g1.id,
      checkInDate: '2026-12-12',
      checkOutDate: '2026-12-14',
    });
    const ci1 = checkInReservation(r1.id, 'desk');
    const token1 = ci1.room.stay?.guestToken;
    assert.ok(token1);

    checkoutAndPurgeRoom(room.id, 'desk');
    assert.equal(getRoomById(room.id)?.stay, null);

    const g2 = createGuest({ propertyId: prop.id, firstName: 'SecondGuest', lastName: 'Two' });
    const r2 = createReservation({
      propertyId: prop.id,
      roomId: room.id,
      guestId: g2.id,
      checkInDate: '2026-12-14',
      checkOutDate: '2026-12-16',
    });
    const ci2 = checkInReservation(r2.id, 'desk');
    assert.equal(ci2.room.stay?.guestName, 'SecondGuest');
    assert.notEqual(ci2.room.stay?.guestToken, token1, 'New guest must receive a fresh guestToken');
  });

  it('REQ-014 & REQ-023: toggles room maintenance mode and restores active stay cleanly', () => {
    const prop = addProperty({ name: 'Maintenance Hotel', type: 'hotel' });
    const room = addRoom(prop.id, 'Room 205', '205')!;
    const guest = createGuest({ propertyId: prop.id, firstName: 'Seyi' });
    // The room shows 'welcome' only while the stay is current, so the stay must
    // span today. Fixed dates made this test fail once they were in the past.
    const isoDay = (offsetDays: number) =>
      new Date(Date.now() + offsetDays * 86_400_000).toISOString().slice(0, 10);
    const res = createReservation({
      propertyId: prop.id,
      roomId: room.id,
      guestId: guest.id,
      checkInDate: isoDay(-2),
      checkOutDate: isoDay(3),
    });
    checkInReservation(res.id, 'desk');

    setRoomMaintenance(room.id, true);
    assert.equal(resolveRoomMode(getRoomById(room.id)!, prop), 'maintenance');

    setRoomMaintenance(room.id, false);
    assert.equal(resolveRoomMode(getRoomById(room.id)!, prop), 'welcome');
  });

  it('REQ-032: persists properties, guests & reservations cleanly across full DB restart', () => {
    const prop = addProperty({ name: 'Restart Recovery Lodge', type: 'shortlet' });
    const room = addRoom(prop.id, 'Loft 1', 'L1')!;
    const guest = createGuest({ propertyId: prop.id, firstName: 'Folake' });
    createReservation({
      propertyId: prop.id,
      roomId: room.id,
      guestId: guest.id,
      checkInDate: '2026-12-20',
      checkOutDate: '2026-12-23',
    });

    // Simulate application process restart
    resetDbConnection();
    getDb();

    assert.ok(listProperties().some((p) => p.id === prop.id));
    assert.ok(listGuests(prop.id).some((g) => g.firstName === 'Folake'));
    assert.equal(listReservations(prop.id).length, 1);
  });

  it('REQ-009 (Offline Fallback): weather never fabricates data when the provider is unreachable', async () => {
    __resetWeatherCache();
    __setWeatherFetch(async () => {
      throw new Error('network down');
    });
    try {
      const weather = await getWeatherForecast(6.5244, 3.3792, 'Lagos State', 'Africa/Lagos');
      assert.equal(weather.locationLabel, 'Lagos State');
      assert.equal(weather.status, 'unavailable');
      assert.equal(weather.currentTemp, null, 'no invented temperature');
      assert.equal(weather.days.length, 0, 'no invented forecast days');
      assert.equal(weather.updatedAt, null);
    } finally {
      __setWeatherFetch(null);
      __resetWeatherCache();
    }
  });

  it('DEF-007 / REQ-030 / AUD-041: Android kiosk wiring (static check; behaviour is unit-tested in Kotlin)', () => {
    // The rules themselves (trusted origin, reboot URL, remote-key mapping, package names) live in
    // KioskPolicy.kt and are exercised by JUnit (android-tv-app/app/src/test, run in CI). This test
    // only checks that MainActivity and the manifest use them; it cannot run the APK.
    const root = path.resolve(process.cwd(), 'android-tv-app/app');
    const activity = fs.readFileSync(path.join(root, 'src/main/java/com/smarthoteltv/kiosk/MainActivity.kt'), 'utf-8');
    const manifest = fs.readFileSync(path.join(root, 'src/main/AndroidManifest.xml'), 'utf-8');
    const releaseNet = fs.readFileSync(path.join(root, 'src/main/res/xml/network_security_config.xml'), 'utf-8');
    assert.ok(fs.existsSync(path.join(root, 'src/test/java/com/smarthoteltv/kiosk/KioskPolicyTest.kt')), 'JUnit tests present');
    assert.match(activity, /KioskPolicy\.jsKeyFor\(event\.keyCode\)/, 'remote keys go through the tested mapping');
    assert.match(activity, /KioskPolicy\.startUrl\(/, 'start URL from the tested rule');
    assert.match(activity, /KioskPolicy\.isPairedTvPage\(/, 'only TV pages on the server are saved');
    assert.match(activity, /shouldOverrideUrlLoading[\s\S]*?!isTrusted\(/, 'navigation off the server is blocked');
    assert.match(activity, /fun launchApp\(packageName: String\) \{\s*if \(!isTrusted\(currentUrl\)\) return/, 'launchApp is origin-guarded');
    assert.match(activity, /fun clearPairedRoom\(\) \{\s*if \(!isTrusted\(currentUrl\)\) return/, 'clearPairedRoom is origin-guarded');
    assert.match(activity, /onReceivedError/, 'auto-retry on boot Wi-Fi delay');
    assert.doesNotMatch(activity, /10\.0\.2\.2/, 'no hard-coded emulator URL');
    assert.match(manifest, /usesCleartextTraffic="false"/);
    assert.match(releaseNet, /cleartextTrafficPermitted="false"/);
    assert.doesNotMatch(releaseNet, /cleartextTrafficPermitted="true"/, 'release config allows no plain HTTP');
  });
});
