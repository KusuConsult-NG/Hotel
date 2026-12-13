/**
 * One name for each remote button, whatever TV the page runs on.
 *
 * Browsers name keys differently: desktop Chromium and Android TV send `ArrowUp`/`Escape`; older
 * WebKit sends `Up`; Samsung Tizen sends Back as keyCode 10009 (`XF86Back`); LG webOS sends Back
 * as keyCode 461 (`GoBack`, or no name at all). Handlers compare against these names instead.
 */
export type TvKey = 'up' | 'down' | 'left' | 'right' | 'ok' | 'back';

const BY_KEY: Record<string, TvKey> = {
  ArrowUp: 'up',
  Up: 'up',
  ArrowDown: 'down',
  Down: 'down',
  ArrowLeft: 'left',
  Left: 'left',
  ArrowRight: 'right',
  Right: 'right',
  Enter: 'ok',
  ' ': 'ok',
  Spacebar: 'ok',
  Select: 'ok',
  Accept: 'ok',
  Escape: 'back',
  Esc: 'back',
  Backspace: 'back',
  BrowserBack: 'back',
  GoBack: 'back',
  Back: 'back',
  XF86Back: 'back',
};

const BY_CODE: Record<number, TvKey> = {
  38: 'up',
  40: 'down',
  37: 'left',
  39: 'right',
  13: 'ok',
  32: 'ok',
  27: 'back',
  8: 'back',
  10009: 'back', // Samsung Tizen
  461: 'back', // LG webOS
};

export function tvKey(e: Pick<KeyboardEvent, 'key' | 'keyCode'>): TvKey | null {
  const byName = e.key ? BY_KEY[e.key] : undefined;
  if (byName) return byName;
  return BY_CODE[e.keyCode] ?? null;
}
