/**
 * Stay Events webhook contract (POST /api/integrations/pms/webhook), HTTP level.
 * This is the open format any client system or no-code bridge sends (DEC-045).
 *  - STAY-CHECKOUT-BOOKING: a check_out naming another booking than the room's current stay
 *    is refused (409) and leaves the current guest in place; a late or repeated checkout for
 *    a previous booking must never erase the guest who checked in after it.
 *  - STAY-CHECKOUT-MATCH: a check_out naming the current booking ends the stay.
 *  - STAY-CHECKOUT-NO-BOOKING: a check_out without bookingId still ends the stay.
 *  - STAY-UPDATE-BOOKING: update_stay for another booking is refused with 409 as well.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import type { Server } from 'node:http';
import { after, before, describe, it } from 'node:test';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hotel-tv-stay-events-'));
process.env.DB_PATH = path.join(tmpDir, 'stay-events.db');
process.env.UPLOADS_DIR = path.join(tmpDir, 'uploads');
process.env.JWT_SECRET = 'stay-events-contract-test-jwt-secret-0123456789';
process.env.DEFAULT_ADMIN_PASSWORD = 'stay-events-bootstrap-admin-pass';
delete process.env.PMS_WEBHOOK_SECRET;

const { createApp } = await import('../server/index.js');
const db = await import('../server/db.js');

let server: Server;
let base = '';

async function send(body: unknown, secret: string) {
  const res = await fetch(`${base}/api/integrations/pms/webhook`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-pms-webhook-secret': secret },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json()) as Record<string, any> };
}

const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
const activeGuest = (roomId: string) => {
  const stay = db.getRoomById(roomId)?.stay;
  return stay && stay.status === 'active' ? stay.guestName : null;
};

describe('Stay Events webhook contract', () => {
  before(async () => {
    server = createApp().app.listen(0);
    await new Promise<void>((resolve) => server.once('listening', () => resolve()));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  after(() => {
    server.close();
    db.resetDbConnection?.();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('STAY-CHECKOUT-BOOKING / MATCH / UPDATE-BOOKING', async () => {
    const prop = db.addProperty({ name: 'Stay Events Hotel', type: 'hotel' });
    const room = db.addRoom(prop.id, 'Room 7', '7')!;
    const secret = db.rotateIntegrationSecret(prop.id, 'test').secret;

    const stayA = { roomId: room.id, bookingId: 'A-1', guestName: 'Amaka', checkIn: day(-2), checkOut: day(0) };
    assert.equal((await send({ event: 'check_in', ...stayA }, secret)).status, 200);
    const stayB = { roomId: room.id, bookingId: 'B-2', guestName: 'Bayo', checkIn: day(0), checkOut: day(3) };
    assert.equal((await send({ event: 'check_in', ...stayB }, secret)).status, 200);
    assert.equal(activeGuest(room.id), 'Bayo');

    const lateCheckout = await send({ event: 'check_out', roomId: room.id, bookingId: 'A-1' }, secret);
    assert.equal(lateCheckout.status, 409, 'a checkout for the previous booking is refused');
    assert.equal(activeGuest(room.id), 'Bayo', 'the current guest is not erased');

    const wrongUpdate = await send({ event: 'update_stay', roomId: room.id, bookingId: 'A-1', checkOut: day(5) }, secret);
    assert.equal(wrongUpdate.status, 409);

    const checkout = await send({ event: 'check_out', roomId: room.id, bookingId: 'B-2' }, secret);
    assert.equal(checkout.status, 200);
    assert.equal(activeGuest(room.id), null);
  });

  it('STAY-CHECKOUT-NO-BOOKING', async () => {
    const prop = db.addProperty({ name: 'Stay Events Lodge', type: 'shortlet' });
    const room = db.addRoom(prop.id, 'Loft', 'L')!;
    const secret = db.rotateIntegrationSecret(prop.id, 'test').secret;
    await send({ event: 'check_in', roomId: room.id, bookingId: 'C-3', guestName: 'Chika', checkIn: day(-1), checkOut: day(2) }, secret);
    assert.equal(activeGuest(room.id), 'Chika');
    assert.equal((await send({ event: 'check_out', roomId: room.id }, secret)).status, 200);
    assert.equal(activeGuest(room.id), null);
  });
});
