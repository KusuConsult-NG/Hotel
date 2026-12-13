import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tvKey } from '../src/lib/tvKeys';

const ev = (key: string, keyCode = 0) => ({ key, keyCode });

test('TVKEYS-a: standard key names map to remote buttons', () => {
  assert.equal(tvKey(ev('ArrowUp', 38)), 'up');
  assert.equal(tvKey(ev('ArrowDown', 40)), 'down');
  assert.equal(tvKey(ev('ArrowLeft', 37)), 'left');
  assert.equal(tvKey(ev('ArrowRight', 39)), 'right');
  assert.equal(tvKey(ev('Enter', 13)), 'ok');
  assert.equal(tvKey(ev(' ', 32)), 'ok');
  assert.equal(tvKey(ev('Escape', 27)), 'back');
  assert.equal(tvKey(ev('Backspace', 8)), 'back');
});

test('TVKEYS-b: Samsung Tizen and LG webOS Back keys', () => {
  assert.equal(tvKey(ev('XF86Back', 10009)), 'back');
  assert.equal(tvKey(ev('', 10009)), 'back');
  assert.equal(tvKey(ev('GoBack', 461)), 'back');
  assert.equal(tvKey(ev('Unidentified', 461)), 'back');
  assert.equal(tvKey(ev('BrowserBack', 166)), 'back');
});

test('TVKEYS-c: old WebKit names and unnamed keys fall back to keyCode', () => {
  assert.equal(tvKey(ev('Up')), 'up');
  assert.equal(tvKey(ev('Down')), 'down');
  assert.equal(tvKey(ev('Unidentified', 40)), 'down');
  assert.equal(tvKey(ev('Unidentified', 13)), 'ok');
});

test('TVKEYS-d: other keys are not remote buttons', () => {
  assert.equal(tvKey(ev('k', 75)), null);
  assert.equal(tvKey(ev('Unidentified', 0)), null);
  assert.equal(tvKey(ev('MediaPlayPause', 179)), null);
});
