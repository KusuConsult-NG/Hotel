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
    const res = createReservation({
      propertyId: prop.id,
      roomId: room.id,
      guestId: guest.id,
      checkInDate: '2026-12-12',
      checkOutDate: '2026-12-16',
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

  it('DEF-007 & REQ-030: Android TV MainActivity persists paired URL, handles OK/Enter & auto-retries', () => {
    const ktPath = path.resolve(
      process.cwd(),
      'android-tv-app/app/src/main/java/com/smarthoteltv/kiosk/MainActivity.kt'
    );
    const src = fs.readFileSync(ktPath, 'utf-8');
    assert.ok(src.includes('keyPairedUrl'), 'Must persist paired room URL in SharedPreferences');
    assert.ok(src.includes('onPageFinished'), 'Must capture /tv/:roomId after pairing');
    assert.ok(src.includes('onReceivedError'), 'Must auto-retry on boot Wi-Fi delay');
    assert.ok(src.includes('KEYCODE_DPAD_CENTER'), 'Must forward TV remote OK button');
    assert.ok(src.includes('fun launchApp('), 'Must expose native Android TV app launcher');
    assert.ok(src.includes('fun clearPairedRoom('), 'Must clear paired URL on revocation');
  });
});
