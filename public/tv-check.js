/*
 * TV browser check (served at /tv-check.html). ES5 only, no build step: it must run on old
 * Smart TV browsers (Samsung Tizen, LG webOS, Hisense VIDAA, Android TV WebView) so it can say
 * whether the main TV screen will work there. It sends nothing anywhere; the result stays on screen.
 *
 * The main app's CSS is built with Tailwind CSS 4, which uses @layer, oklch() colours, color-mix()
 * and @property. Browsers without them show the TV screen unstyled. Chromium 111+ has all four.
 */
(function () {
  'use strict';

  var ua = navigator.userAgent || '';

  function match(re) {
    var m = ua.match(re);
    return m ? m[1] : '';
  }

  function cssSupports(prop, value) {
    try {
      return !!(window.CSS && CSS.supports && CSS.supports(prop, value));
    } catch (e) {
      return false;
    }
  }

  // @layer has no CSS.supports() test: apply a layered rule and see whether it took effect.
  function supportsLayer() {
    try {
      var style = document.createElement('style');
      style.appendChild(document.createTextNode('@layer tvcheck { #tvcheck-layer { width: 7px; } }'));
      document.head.appendChild(style);
      var el = document.createElement('div');
      el.id = 'tvcheck-layer';
      document.body.appendChild(el);
      var ok = el.offsetWidth === 7;
      document.body.removeChild(el);
      document.head.removeChild(style);
      return ok;
    } catch (e) {
      return false;
    }
  }

  function supportsSyntax(src) {
    try {
      // eslint-disable-next-line no-new-func
      new Function(src);
      return true;
    } catch (e) {
      return false;
    }
  }

  function storageWorks() {
    try {
      localStorage.setItem('tvcheck', '1');
      var ok = localStorage.getItem('tvcheck') === '1';
      localStorage.removeItem('tvcheck');
      return ok;
    } catch (e) {
      return false;
    }
  }

  var chrome = match(/(?:Chrome|Chromium)\/(\d+)/);
  var os = /Tizen/i.test(ua) ? 'Samsung Tizen ' + match(/Tizen[ \/]?([\d.]+)/i)
    : /Web0S|webOS/i.test(ua) ? 'LG webOS'
    : /VIDAA/i.test(ua) ? 'Hisense VIDAA'
    : /Android/i.test(ua) ? 'Android ' + match(/Android ([\d.]+)/)
    : /CrOS/.test(ua) ? 'ChromeOS'
    : /Windows/.test(ua) ? 'Windows'
    : /Linux/.test(ua) ? 'Linux'
    : /Mac OS X/.test(ua) ? 'macOS'
    : 'unknown';
  var engine = chrome ? 'Chromium ' + chrome
    : /Firefox\/(\d+)/.test(ua) ? 'Firefox ' + match(/Firefox\/(\d+)/)
    : /AppleWebKit/.test(ua) ? 'WebKit ' + match(/AppleWebKit\/([\d.]+)/)
    : 'unknown';

  // needed: the TV screen cannot work without it. style: without it the screen shows unstyled.
  var checks = [
    { key: 'layer', name: 'CSS @layer', kind: 'style', ok: supportsLayer() },
    { key: 'oklch', name: 'CSS oklch() colours', kind: 'style', ok: cssSupports('color', 'oklch(50% 0.1 200)') },
    { key: 'colormix', name: 'CSS color-mix()', kind: 'style', ok: cssSupports('color', 'color-mix(in oklab, red 50%, blue)') },
    { key: 'property', name: 'CSS @property', kind: 'style', ok: !!(window.CSS && CSS.registerProperty) },
    { key: 'vars', name: 'CSS variables', kind: 'needed', ok: cssSupports('--x', '1') },
    { key: 'gap', name: 'Flexbox gap', kind: 'style', ok: cssSupports('gap', '1px') },
    { key: 'modules', name: 'JavaScript modules', kind: 'needed', ok: 'noModule' in document.createElement('script') },
    { key: 'es2020', name: 'Modern JavaScript (?. and ??)', kind: 'needed', ok: supportsSyntax('var a = {}; return a?.b ?? 1;') },
    { key: 'fetch', name: 'fetch()', kind: 'needed', ok: typeof window.fetch === 'function' },
    { key: 'sse', name: 'Live updates (EventSource)', kind: 'needed', ok: typeof window.EventSource === 'function' },
    { key: 'storage', name: 'Saved pairing (localStorage)', kind: 'needed', ok: storageWorks() },
    { key: 'tz', name: 'Time zones (Intl)', kind: 'needed', ok: (function () {
      try { return !!new Intl.DateTimeFormat('en', { timeZone: 'Africa/Lagos' }).format(new Date()); } catch (e) { return false; }
    })() }
  ];

  var missingNeeded = [];
  var missingStyle = [];
  for (var i = 0; i < checks.length; i++) {
    if (!checks[i].ok) (checks[i].kind === 'needed' ? missingNeeded : missingStyle).push(checks[i].name);
  }

  var verdict = document.getElementById('verdict');
  if (missingNeeded.length) {
    verdict.className = 'bad';
    verdict.innerHTML = 'Not supported: this browser cannot run the TV screen. Missing: ' + missingNeeded.join(', ') + '.';
  } else if (missingStyle.length) {
    verdict.className = 'warn';
    verdict.innerHTML = 'Works, but looks wrong: the TV screen would run without its styling. Missing: ' + missingStyle.join(', ') + '.';
  } else {
    verdict.className = 'ok';
    verdict.innerHTML = 'Supported: this browser has everything the TV screen uses.';
  }

  function row(table, name, value, cls) {
    var tr = document.createElement('tr');
    var a = document.createElement('td');
    var b = document.createElement('td');
    a.className = 'name';
    a.appendChild(document.createTextNode(name));
    if (cls) b.className = cls;
    b.appendChild(document.createTextNode(value));
    tr.appendChild(a);
    tr.appendChild(b);
    table.appendChild(tr);
  }

  var browser = document.getElementById('browser');
  row(browser, 'System', os);
  row(browser, 'Browser engine', engine);
  row(browser, 'Window', window.innerWidth + ' x ' + window.innerHeight);
  row(browser, 'Screen', screen.width + ' x ' + screen.height + ' @' + (window.devicePixelRatio || 1) + 'x');
  row(browser, 'User agent', ua);

  var features = document.getElementById('features');
  for (var j = 0; j < checks.length; j++) {
    row(features, checks[j].name, checks[j].ok ? 'yes' : 'no', checks[j].ok ? 'yes' : 'no');
  }

  // A short line someone can read out or type: engine, system and every check as 1/0.
  var bits = '';
  for (var k = 0; k < checks.length; k++) bits += checks[k].ok ? '1' : '0';
  var code = 'TVCHECK1 ' + engine.replace(/ /g, '') + ' ' + os.replace(/ /g, '') + ' ' + bits + ' ' + window.innerWidth + 'x' + window.innerHeight;
  document.getElementById('code').innerHTML = '';
  document.getElementById('code').appendChild(document.createTextNode(code));

  window.__tvCheck = { engine: engine, os: os, checks: checks, missingNeeded: missingNeeded, missingStyle: missingStyle, code: code };

  // Show what the remote sends, so we know which keys reach the browser (Back is often 10009 on
  // Tizen and 461 on webOS). preventDefault on Back keeps the page open while testing.
  var seen = [];
  document.addEventListener('keydown', function (e) {
    var label = (e.key || '?') + '/' + (e.keyCode || e.which || 0);
    seen.unshift(label);
    if (seen.length > 8) seen.length = 8;
    var keys = document.getElementById('keys');
    keys.innerHTML = '';
    keys.appendChild(document.createTextNode(seen.join('  ')));
    var kc = e.keyCode || e.which;
    if (kc === 8 || kc === 27 || kc === 10009 || kc === 461) {
      if (e.preventDefault) e.preventDefault();
    }
  });
})();
