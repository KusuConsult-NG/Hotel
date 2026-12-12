import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'smart-hotel-tv-p45-'));
process.env.DB_PATH = path.join(tmpDir, 'p45.db');
process.env.UPLOADS_DIR = path.join(tmpDir, 'uploads');
process.env.JWT_SECRET = 'phase4-5-test-jwt-secret-with-32-plus-chars-77777';
process.env.DEFAULT_ADMIN_PASSWORD = 'phase4-5-bootstrap-admin-pass';

import {
  addProperty,
  addRoom,
  clearScreenOverride,
  createDisplayTemplate,
  createScreenOverride,
  deleteDisplayTemplate,
  getDb,
  getRoomById,
  listDisplayTemplates,
  listScreenOverrides,
  resetDbConnection,
  resolveRoomMode,
  updateRoomStay,
} from '../server/db.js';

describe('Phase 4 & 5 — Scheduled Occasions, Display Templates & Screen Overrides', () => {
  before(() => {
    getDb();
  });

  after(() => {
    resetDbConnection();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('REQ-018: activates special occasion strictly within configured start_at / end_at window', () => {
    const prop = addProperty({ name: 'Schedule Resort', type: 'hotel' });
    const room = addRoom(prop.id, 'Suite 601', '601')!;

    updateRoomStay(room.id, {
      guestName: 'Zainab',
      checkIn: '2026-12-10',
      checkOut: '2026-12-20',
      checkoutTime: '11:00 AM',
      status: 'active',
      modeOverride: 'auto',
      occasion: {
        enabled: true,
        type: 'birthday',
        headline: 'Happy Birthday, Zainab',
        message: 'Wishing you a wonderful celebration!',
        activeFrom: '2026-12-14T08:00:00.000Z',
        activeUntil: '2026-12-14T23:59:59.000Z',
      },
    });

    const savedRoom = getRoomById(room.id)!;

    // Before scheduled window -> welcome
    assert.equal(resolveRoomMode(savedRoom, prop, new Date('2026-12-13T12:00:00.000Z')), 'welcome');
    // Inside scheduled window -> occasion
    assert.equal(resolveRoomMode(savedRoom, prop, new Date('2026-12-14T15:30:00.000Z')), 'occasion');
    // After scheduled window -> welcome
    assert.equal(resolveRoomMode(savedRoom, prop, new Date('2026-12-15T09:00:00.000Z')), 'welcome');
  });

  it('REQ-028: enforces time-limited screen_overrides priority and automatic expiry', () => {
    const prop = addProperty({ name: 'Override Hotel', type: 'hotel' });
    const room = addRoom(prop.id, 'Room 701', '701')!;

    updateRoomStay(room.id, {
      guestName: 'Emeka',
      checkIn: '2026-12-10',
      checkOut: '2026-12-20',
      checkoutTime: '11:00 AM',
      status: 'active',
      modeOverride: 'auto',
      occasion: { enabled: false, type: 'birthday', headline: '', message: '' },
    });

    const savedRoom = getRoomById(room.id)!;
    createScreenOverride({
      roomId: room.id,
      mode: 'maintenance',
      reason: 'Scheduled TV calibration',
      expiresAt: '2026-12-12T18:00:00.000Z',
      createdBy: 'admin@smarthoteltv.com',
    });

    assert.equal(listScreenOverrides([room.id]).length, 1);
    // Before expiry -> maintenance override wins
    assert.equal(
      resolveRoomMode(savedRoom, prop, new Date('2026-12-12T12:00:00.000Z')),
      'maintenance'
    );
    // After expiry -> falls back to active stay welcome
    assert.equal(
      resolveRoomMode(savedRoom, prop, new Date('2026-12-12T19:00:00.000Z')),
      'welcome'
    );

    clearScreenOverride(room.id);
    assert.equal(listScreenOverrides([room.id]).length, 0);
  });

  it('REQ-027: creates, lists & deletes reusable Display Templates', () => {
    const prop = addProperty({ name: 'Template Hotel', type: 'shortlet' });
    const tpl = createDisplayTemplate({
      propertyId: prop.id,
      name: 'Festive Gold Theme',
      config: {
        accentColor: '#78350f',
        defaultWelcomeNote: 'Season greetings from our team!',
        farewellMessage: 'Warm wishes for your journey ahead.',
        quietHours: '23:00–07:00',
      },
    });

    const list = listDisplayTemplates(prop.id);
    assert.equal(list.length, 1);
    assert.equal(list[0].name, 'Festive Gold Theme');
    assert.equal(list[0].config.accentColor, '#78350f');

    assert.equal(deleteDisplayTemplate(tpl.id), true);
    assert.equal(listDisplayTemplates(prop.id).length, 0);
  });
});
