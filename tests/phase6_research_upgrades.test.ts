import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

describe('Research-Driven Production Upgrades — Tizen, webOS, MDM & Smart Key-Card', () => {
  it('verifies Samsung Tizen (.wgt) commercial wrapper config & Return key forwarding', () => {
    const cfg = fs.readFileSync(path.resolve(process.cwd(), 'tizen-app/config.xml'), 'utf-8');
    const html = fs.readFileSync(path.resolve(process.cwd(), 'tizen-app/index.html'), 'utf-8');
    assert.ok(cfg.includes('tv-samsung'));
    assert.ok(cfg.includes('tv.inputdevice'));
    assert.ok(html.includes('10009'), 'Must handle Samsung Tizen Return keyCode 10009');
    assert.ok(html.includes('TV_REMOTE_KEY'));
  });

  it('verifies LG webOS (.ipk) commercial wrapper appinfo & Back key forwarding', () => {
    const info = JSON.parse(
      fs.readFileSync(path.resolve(process.cwd(), 'webos-app/appinfo.json'), 'utf-8')
    ) as { id: string; resolution: string; type: string };
    const html = fs.readFileSync(path.resolve(process.cwd(), 'webos-app/index.html'), 'utf-8');
    assert.equal(info.resolution, '1920x1080');
    assert.equal(info.type, 'web');
    assert.ok(html.includes('461'), 'Must handle LG webOS Back keyCode 461');
    assert.ok(html.includes('TV_REMOTE_KEY'));
  });

  it('verifies Android TV MainActivity implements Device Owner guarded clearStreamingAppData', () => {
    const kt = fs.readFileSync(
      path.resolve(
        process.cwd(),
        'android-tv-app/app/src/main/java/com/smarthoteltv/kiosk/MainActivity.kt'
      ),
      'utf-8'
    );
    assert.ok(kt.includes('fun clearStreamingAppData()'));
    assert.ok(kt.includes('isDeviceOwnerApp'));
    assert.ok(kt.includes('clearApplicationUserData'));
  });

  it('verifies Smart Key-Card / Home Assistant webhook endpoint is wired in server/index.ts', () => {
    const srv = fs.readFileSync(path.resolve(process.cwd(), 'server/index.ts'), 'utf-8');
    assert.ok(srv.includes('/api/integrations/keycard/event'));
    assert.ok(srv.includes('card_inserted'));
    assert.ok(srv.includes('card_removed'));
  });
});
