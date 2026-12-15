/**
 * Smart key-card webhook (POST /api/integrations/keycard/event), HTTP level.
 *  - KEYCARD-AUTH: a missing or unknown secret is refused.
 *  - KEYCARD-ISOLATION: a property's secret cannot reach another property's room.
 *  - KEYCARD-VALIDATION: unknown events are refused before any room lookup.
 *  - KEYCARD-NO-DOUBLE-COUNT: the server does not record tv_wake itself (the TV does when it
 *    receives 'wake'), so one key-card insertion is counted once; the event is audited.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import type { Server } from 'node:http';
import { after, before, describe, it } from 'node:test';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hotel-tv-keycard-'));
process.env.DB_PATH = path.join(tmpDir, 'keycard.db');
process.env.UPLOADS_DIR = path.join(tmpDir, 'uploads');
process.env.JWT_SECRET = 'keycard-webhook-test-jwt-secret-0123456789abcdef';
process.env.DEFAULT_ADMIN_PASSWORD = 'keycard-bootstrap-admin-pass';
delete process.env.PMS_WEBHOOK_SECRET;

const { createApp } = await import('../server/index.js');
const db = await import('../server/db.js');

let server: Server;
let base = '';

async function post(body: unknown, secret?: string) {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (secret) headers['x-hardware-secret'] = secret;
  const res = await fetch(`${base}/api/integrations/keycard/event`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json()) as Record<string, any> };
}

function countEvents(table: 'analytics_events' | 'audit_logs', roomId: string, column: string, value: string) {
  const row = db
    .getDb()
    .prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE room_id = ? AND ${column} = ?`)
    .get(roomId, value) as { n: number };
  return row.n;
}

describe('Smart key-card webhook', () => {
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

  it('KEYCARD-AUTH / ISOLATION / VALIDATION / NO-DOUBLE-COUNT', async () => {
    const propA = db.addProperty({ name: 'Keycard A', type: 'hotel' });
    const propB = db.addProperty({ name: 'Keycard B', type: 'hotel' });
    const roomA = db.addRoom(propA.id, 'Room 1', '1')!;
    const roomB = db.addRoom(propB.id, 'Room 2', '2')!;
    const secretA = db.rotateIntegrationSecret(propA.id, 'test').secret;

    assert.equal((await post({ roomId: roomA.id, event: 'card_inserted' })).status, 401);
    assert.equal((await post({ roomId: roomA.id, event: 'card_inserted' }, 'whsec_wrong')).status, 401);

    assert.equal((await post({ roomId: roomB.id, event: 'card_inserted' }, secretA)).status, 404);
    assert.equal(countEvents('audit_logs', roomB.id, 'action', 'KEYCARD_INSERTED'), 0);

    assert.equal((await post({ roomId: roomA.id, event: 'door_opened' }, secretA)).status, 400);

    const inserted = await post({ roomId: roomA.id, event: 'card_inserted' }, secretA);
    assert.equal(inserted.status, 200);
    assert.equal(inserted.body.notifiedDisplays, 0, 'no paired screen is connected in this test');
    assert.equal(countEvents('analytics_events', roomA.id, 'event_type', 'tv_wake'), 0);
    assert.equal(countEvents('audit_logs', roomA.id, 'action', 'KEYCARD_INSERTED'), 1);

    const removed = await post({ roomId: roomA.id, event: 'card_removed' }, secretA);
    assert.equal(removed.status, 200);
    assert.equal(countEvents('audit_logs', roomA.id, 'action', 'KEYCARD_REMOVED'), 1);
  });
});
