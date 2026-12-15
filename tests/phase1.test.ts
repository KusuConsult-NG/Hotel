import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';

// Configure isolated temporary DB & uploads directory BEFORE importing db module
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'smart-hotel-tv-test-'));
process.env.DB_PATH = path.join(tmpDir, 'test.db');
process.env.UPLOADS_DIR = path.join(tmpDir, 'uploads');
process.env.JWT_SECRET = 'test-jwt-secret-with-at-least-32-characters-12345';
// The bootstrap admin password is never a built-in default; tests supply one explicitly.
process.env.DEFAULT_ADMIN_PASSWORD = 'phase1-bootstrap-admin-pass';

import {
  issueDeviceToken,
  issueUserToken,
  verifyDeviceToken,
  verifyPassword,
  verifyUserToken,
} from '../server/auth.js';
import {
  ConflictError,
  UPLOADS_DIR,
  addProperty,
  addRoom,
  checkInReservation,
  checkoutAndPurgeRoom,
  createGuest,
  createMediaAsset,
  createReservation,
  createServiceRequest,
  createUser,
  findUserByEmail,
  getDb,
  getMediaAssetById,
  getRecentAuditLogs,
  getRoomById,
  isDeviceSessionActive,
  listDevices,
  listProperties,
  listReservations,
  listServiceRequests,
  listUsers,
  logAudit,
  registerDeviceSession,
  resetDbConnection,
  resolveRoomMode,
  revokeDevice,
  setRoomMaintenance,
  updateRoomStay,
} from '../server/db.js';
import {
  extractGuestNameFromSummary,
  parseIcalEvents,
  processPmsWebhook,
} from '../server/integrations.js';
import { formatWifiQrString } from '../src/lib/api.js';

const REQUIRED_19_TABLES = [
  'roles',
  'users',
  'properties',
  'property_memberships',
  'rooms',
  'guests',
  'reservations',
  'devices',
  'device_sessions',
  'amenities',
  'house_rules',
  'wifi_configurations',
  'guest_guide_content',
  'media_assets',
  'display_templates',
  'special_occasions',
  'display_schedules',
  'screen_overrides',
  'audit_logs',
];

describe('Phase 1 Remediation — Database, Security, Reservations & Device Revocation', () => {
  before(() => {
    getDb();
  });

  after(() => {
    resetDbConnection();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('REQ-032 & REQ-040: applies 19-table migration with zero video fixtures in clean DB', () => {
    const db = getDb();
    const tables = (
      db.prepare(`SELECT name FROM sqlite_master WHERE type='table'`).all() as Array<{
        name: string;
      }>
    ).map((r) => r.name);

    for (const required of REQUIRED_19_TABLES) {
      assert.ok(tables.includes(required), `Missing required relational table: ${required}`);
    }

    // Must have ZERO auto-seeded properties or video fixtures
    assert.equal(listProperties().length, 0, 'Production DB must not auto-seed demo properties');
  });

  it('REQ-022 & REQ-033: authenticates bootstrap super admin and rejects invalid/tampered tokens', () => {
    const admin = findUserByEmail('admin@smarthoteltv.com');
    assert.ok(admin, 'Bootstrap super admin should exist');
    assert.equal(admin.role, 'super_admin');
    assert.equal(verifyPassword('phase1-bootstrap-admin-pass', admin.passwordHash), true);
    assert.equal(verifyPassword('admin123', admin.passwordHash), false, 'admin123 must never be the bootstrap password');
    assert.equal(verifyPassword('wrong-pass', admin.passwordHash), false);

    const token = issueUserToken(admin);
    const decoded = verifyUserToken(token);
    assert.equal(decoded?.email, 'admin@smarthoteltv.com');
    assert.equal(verifyUserToken(`${token}tampered`), null);
  });

  it('REQ-031 & REQ-033: enforces strict cross-property isolation for users, audit logs & requests', () => {
    const propA = addProperty({ name: 'Alpha Suites', type: 'shortlet', wifiSsid: 'AlphaNet' });
    const propB = addProperty({ name: 'Beta Hotel', type: 'hotel', wifiSsid: 'BetaNet' });

    const roomA = addRoom(propA.id, 'Suite A1', 'A1')!;
    const roomB = addRoom(propB.id, 'Suite B1', 'B1')!;

    createUser({
      name: 'Manager A',
      email: 'mgr-a@alpha.test',
      password: 'password123',
      role: 'manager',
      propertyId: propA.id,
    });
    createUser({
      name: 'Manager B',
      email: 'mgr-b@beta.test',
      password: 'password123',
      role: 'manager',
      propertyId: propB.id,
    });

    logAudit({ actor: 'mgr-a@alpha.test', action: 'TEST_A', propertyId: propA.id, roomId: roomA.id });
    logAudit({ actor: 'mgr-b@beta.test', action: 'TEST_B', propertyId: propB.id, roomId: roomB.id });

    createServiceRequest({ roomId: roomA.id, type: 'towels', title: 'Alpha Towels' });
    createServiceRequest({ roomId: roomB.id, type: 'dining', title: 'Beta Dinner' });

    // Property A scoped queries must never leak Property B records
    const usersA = listUsers(propA.id);
    assert.equal(usersA.every((u) => u.propertyId === propA.id), true);

    const logsA = getRecentAuditLogs(40, propA.id);
    assert.ok(logsA.length >= 1);
    assert.equal(logsA.every((l) => l.propertyId === propA.id), true);

    const reqsA = listServiceRequests(propA.id);
    assert.equal(reqsA.length, 1);
    assert.equal(reqsA[0].title, 'Alpha Towels');
  });

  it('REQ-016, REQ-017 & REQ-020: enforces reservation conflict prevention, rotating guest token & checkout PII purge', () => {
    const prop = addProperty({ name: 'Lifecycle Resort', type: 'hotel' });
    const room = addRoom(prop.id, 'Ocean Room 201', '201')!;
    const guest1 = createGuest({ propertyId: prop.id, firstName: 'Ngozi', lastName: 'Eze' });
    const guest2 = createGuest({ propertyId: prop.id, firstName: 'Ibrahim', lastName: 'Sani' });

    const res1 = createReservation({
      propertyId: prop.id,
      roomId: room.id,
      guestId: guest1.id,
      checkInDate: '2026-12-15',
      checkOutDate: '2026-12-18',
    });

    // Overlapping reservation MUST throw ConflictError (409)
    assert.throws(
      () =>
        createReservation({
          propertyId: prop.id,
          roomId: room.id,
          guestId: guest2.id,
          checkInDate: '2026-12-17',
          checkOutDate: '2026-12-20',
        }),
      ConflictError
    );

    // Non-overlapping back-to-back reservation MUST succeed
    const res2 = createReservation({
      propertyId: prop.id,
      roomId: room.id,
      guestId: guest2.id,
      checkInDate: '2026-12-18',
      checkOutDate: '2026-12-21',
    });
    assert.equal(listReservations(prop.id).length, 2);
    assert.equal(res2.status, 'created');

    // Check-in generates rotating guestToken & activates room stay
    const checkedIn = checkInReservation(res1.id, 'desk@test');
    assert.ok(checkedIn.room.stay?.guestToken && checkedIn.room.stay.guestToken.length >= 20);
    assert.equal(checkedIn.room.stay?.guestName, 'Ngozi');

    // Attach a private guest portrait file on disk and verify checkout deletes it
    const fakePhoto = 'guest-portrait-test.jpg';
    const fakePath = path.join(UPLOADS_DIR, fakePhoto);
    fs.writeFileSync(fakePath, 'fake-image-bytes');
    const asset = createMediaAsset({
      propertyId: prop.id,
      roomId: room.id,
      category: 'occasion_photo',
      filename: fakePhoto,
      mimeType: 'image/jpeg',
      sizeBytes: 16,
      isPrivate: true,
    });

    checkedIn.room.stay!.occasion = {
      enabled: true,
      type: 'birthday',
      headline: 'Happy Birthday, Ngozi',
      message: 'Enjoy your day!',
      imageUrl: `/api/media/${asset.id}`,
    };
    updateRoomStay(room.id, checkedIn.room.stay);
    assert.equal(fs.existsSync(fakePath), true);

    // Checkout must clear guest stay, delete physical photo file, and soft-delete media asset
    const afterCheckout = checkoutAndPurgeRoom(room.id, 'desk@test')!;
    assert.equal(afterCheckout.stay, null);
    assert.equal(afterCheckout.status, 'available');
    assert.equal(fs.existsSync(fakePath), false, 'Private guest photo must be deleted on checkout');
    assert.equal(getMediaAssetById(asset.id), null, 'Soft-deleted media asset must not be retrievable');
  });

  it('REQ-014 & REQ-019: deterministic screen priority (maintenance > override > checkout > occasion > welcome > vacant)', () => {
    const prop = addProperty({ name: 'Priority Hotel', type: 'hotel' });
    const room = addRoom(prop.id, 'Room 301', '301')!;
    assert.equal(resolveRoomMode(room, prop), 'vacant');

    // Deterministic clock (property timezone defaults to Africa/Lagos, UTC+1)
    const at = (iso: string) => new Date(iso);
    updateRoomStay(room.id, {
      guestName: 'Kemi',
      checkIn: '2030-01-10',
      checkOut: '2030-01-13',
      checkoutTime: '11:00 AM',
      status: 'active',
      modeOverride: 'auto',
      occasion: { enabled: false, type: 'birthday', headline: '', message: '' },
    });
    assert.equal(resolveRoomMode(getRoomById(room.id)!, prop, at('2030-01-11T12:00:00Z')), 'welcome');

    // Enable occasion -> occasion mode
    const rOcc = getRoomById(room.id)!;
    rOcc.stay!.occasion.enabled = true;
    updateRoomStay(room.id, rOcc.stay);
    assert.equal(resolveRoomMode(getRoomById(room.id)!, prop, at('2030-01-11T12:00:00Z')), 'occasion');

    // Checkout date, before the 11:00 deadline (09:00 Lagos) -> checkout beats occasion
    assert.equal(resolveRoomMode(getRoomById(room.id)!, prop, at('2030-01-13T08:00:00Z')), 'checkout');
    // After the checkout deadline (12:00 Lagos) the stay is over -> vacant, guest hidden
    assert.equal(resolveRoomMode(getRoomById(room.id)!, prop, at('2030-01-13T11:00:00Z')), 'vacant');
    // A manual mode override does not keep an expired guest on screen
    const rMan = getRoomById(room.id)!;
    rMan.stay!.modeOverride = 'welcome';
    updateRoomStay(room.id, rMan.stay);
    assert.equal(resolveRoomMode(getRoomById(room.id)!, prop, at('2030-01-13T11:00:00Z')), 'vacant');

    // Maintenance beats everything
    setRoomMaintenance(room.id, true);
    assert.equal(resolveRoomMode(getRoomById(room.id)!, prop), 'maintenance');
  });

  it('REQ-030 & REQ-034: device pairing session registration & immediate revocation', () => {
    const prop = addProperty({ name: 'Device Hotel', type: 'hotel' });
    const room = addRoom(prop.id, 'Room 401', '401')!;
    const rawToken = issueDeviceToken(room.id);

    const device = registerDeviceSession({
      propertyId: prop.id,
      roomId: room.id,
      roomName: room.name,
      platform: 'smart-tv',
      rawToken,
    });

    assert.ok(verifyDeviceToken(rawToken, room.id));
    assert.equal(isDeviceSessionActive(rawToken, room.id), true);
    assert.equal(listDevices(prop.id).length, 1);

    // Revoke device -> session must immediately become invalid
    revokeDevice(device.id);
    assert.equal(isDeviceSessionActive(rawToken, room.id), false);
  });

  it('REQ-007 & REQ-038: encodes valid Wi-Fi QR payloads and parses iCal/PMS check-ins', () => {
    assert.equal(
      formatWifiQrString('Hotel_Guest', 'pass;123:abc', undefined),
      'WIFI:T:WPA;S:Hotel_Guest;P:pass\\;123\\:abc;;'
    );
    assert.equal(formatWifiQrString('OpenLobby', '', undefined), 'WIFI:T:nopass;S:OpenLobby;;');

    const ics = [
      'BEGIN:VCALENDAR',
      'BEGIN:VEVENT',
      'DTSTART;VALUE=DATE:20261212',
      'DTEND;VALUE=DATE:20261215',
      'SUMMARY:Reserved - Adaobi Okafor',
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n');
    const events = parseIcalEvents(ics);
    assert.equal(events.length, 1);
    assert.equal(extractGuestNameFromSummary(events[0].summary), 'Adaobi');

    const prop = addProperty({ name: 'Webhook Hotel', type: 'hotel' });
    const room = addRoom(prop.id, 'Room 501', '501')!;
    const pmsRes = processPmsWebhook(
      {
        provider: 'cloudbeds',
        event: 'check_in',
        roomId: room.id,
        guestName: 'Chuka',
        checkIn: '2026-12-12',
        checkOut: '2026-12-14',
      },
      prop.id
    );
    assert.equal(pmsRes.room.stay?.guestName, 'Chuka');
    // A webhook authenticated for another property cannot touch this room (AUD-003)
    const other = addProperty({ name: 'Other Webhook Hotel', type: 'hotel' });
    assert.throws(() =>
      processPmsWebhook({ event: 'check_in', roomId: room.id, guestName: 'Intruder' }, other.id)
    );
    assert.ok(pmsRes.room.stay?.guestToken, 'PMS check-in must issue a rotating guestToken');
  });
});
