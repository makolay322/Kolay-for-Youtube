/* Unit test for content/playlist.js (O5):
 *  - fast path uses ytd-playlist-video-renderer directly without O(n^2) link climbing
 *  - generic fallback still finds items when ytd-playlist-video-renderer is absent
 *  - nextItem caches results and skips done/failed/disconnected items
 *  - lastReason diagnostics remain intact
 *   node tools/test-playlist.js   -> exit 1 on failure */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');
const EXT = path.resolve(__dirname, '..', 'extension');

function createEnv() {
  let renderers = [];
  let links = [];
  let popupItems = [];
  let qsaLinksCount = 0;

  const ctx = {
    console, setTimeout, clearTimeout,
    MouseEvent: class { constructor(t) { this.type = t; } },
    KeyboardEvent: class { constructor(t) { this.type = t; } },
    location: { pathname: '/playlist', search: '?list=PL123' },
    scrollTo() {},
    document: {
      body: { click() {} },
      documentElement: { scrollHeight: 1000 },
      dispatchEvent() {},
      querySelectorAll(sel) {
        if (sel === 'ytd-playlist-video-renderer') return renderers;
        if (sel === 'a[href*="/watch?v="]') { qsaLinksCount++; return links; }
        if (sel.includes('ytd-menu-service-item-renderer')) return popupItems;
        return [];
      },
    },
    chrome: { runtime: { onMessage: { addListener() {}, removeListener() {} } } },
    YTX: {
      s: { p_waitMenu: 30, p_waitRemoved: 30, p_extraText: '', p_limit: 0, p_maxLoadTries: 1, p_scrollDelay: 5, p_stepDelay: 5, p_maxFailStreak: 3 },
      __test: {},
      sleep: (ms) => new Promise((r) => setTimeout(r, Math.min(ms, 5))),
      visible: (el) => !!(el && el._visible !== false),
      realClick(el) { if (el && el.onClick) el.onClick(); },
      waitFor: async (fn, timeout) => {
        const end = Date.now() + timeout;
        while (Date.now() < end) {
          const v = fn();
          if (v) return v;
          await new Promise((r) => setTimeout(r, 5));
        }
        return null;
      },
      onNav() {}, offNav() {},
      register(m) { ctx._mod = m; },
    },
  };
  ctx.window = ctx; ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(EXT, 'content/playlist.js'), 'utf8'), ctx, { filename: 'content/playlist.js' });
  ctx._mod.start();

  return {
    H: ctx.YTX.__test,
    setRenderers(arr) { renderers = arr; },
    setLinks(arr) { links = arr; },
    setPopupItems(arr) { popupItems = arr; },
    getQsaLinksCount: () => qsaLinksCount,
    resetCounts() { qsaLinksCount = 0; },
    body: ctx.document.body,
  };
}

function makeRenderer(id, hasMenu = true) {
  const link = { getAttribute: (k) => (k === 'href' ? '/watch?v=' + id : null), closest: () => null };
  const btn = hasMenu ? { onClick() {} } : null;
  return {
    id, isConnected: true, _visible: true, dataset: {},
    scrollIntoView() {},
    dispatchEvent() {},
    querySelector(sel) {
      if (sel.includes('a[href*="/watch?v="]')) return link;
      if (sel.includes('MenuButton')) return btn;
      return null;
    },
  };
}

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

test('O5 fast path: uses ytd-playlist-video-renderer directly without querying watch links', () => {
  const env = createEnv();
  const items = Array.from({ length: 500 }, (_, i) => makeRenderer('VID' + String(i).padStart(8, '0')));
  env.setRenderers(items);
  const found = env.H.findItems();
  assert.strictEqual(found.length, 500);
  assert.strictEqual(env.getQsaLinksCount(), 0, 'fast path must not query watch links');
  assert.strictEqual(env.H.snapshot().items, 500);
});

test('O5 generic fallback: climbs ancestors when ytd-playlist-video-renderer is absent', () => {
  const env = createEnv();
  const menuBtn = {};
  const tile = {
    parentElement: env.body,
    dataset: {},
    isConnected: true,
    querySelectorAll(sel) {
      if (sel.includes('MenuButton')) return [menuBtn];
      if (sel.includes('a[href*="/watch?v="]')) return [link];
      return [];
    },
  };
  const link = {
    parentElement: tile,
    getAttribute: (k) => (k === 'href' ? '/watch?v=AAAAAAAAAAA' : null),
    closest: () => null,
  };
  const skippedLink = {
    parentElement: env.body,
    getAttribute: (k) => (k === 'href' ? '/watch?v=BBBBBBBBBBB' : null),
    closest: (sel) => (sel.includes('ytd-playlist-header-renderer') ? {} : null),
  };
  env.setRenderers([]);
  env.setLinks([link, skippedLink]);
  const found = env.H.findItems();
  assert.strictEqual(found.length, 1);
  assert.strictEqual(found[0], tile);
});

test('O5 nextItem: caches list and advances across done/failed/disconnected items', () => {
  const env = createEnv();
  const a = makeRenderer('AAAAAAAAAAA');
  const b = makeRenderer('BBBBBBBBBBB');
  const c = makeRenderer('CCCCCCCCCCC');
  env.setRenderers([a, b]);
  assert.strictEqual(env.H.nextItem(), a);
  a.dataset.ytxpDone = '1';
  assert.strictEqual(env.H.nextItem(), b);
  b.isConnected = false;
  // Cache exhausted -> refreshes via findItems() and finds newly loaded c
  env.setRenderers([c]);
  assert.strictEqual(env.H.nextItem(), c);
});

test('O5 diagnostics: lastReason reports missing menu button and missing remove item', async () => {
  const env = createEnv();
  const noMenu = makeRenderer('AAAAAAAAAAA', false);
  env.setRenderers([noMenu]);
  assert.strictEqual(await env.H.removeOne(noMenu), false);
  assert.strictEqual(env.H.snapshot().lastReason, 'no menu button');

  const withMenu = makeRenderer('BBBBBBBBBBB', true);
  env.setPopupItems([{ _visible: true, textContent: 'Save to queue', children: [] }]);
  assert.strictEqual(await env.H.removeOne(withMenu), false);
  assert(env.H.snapshot().lastReason.includes('no remove item; menu shows: Save to queue'), env.H.snapshot().lastReason);
});

(async () => {
  let passed = 0;
  for (const [name, fn] of tests) {
    try { await fn(); passed++; } catch (e) { console.error('FAIL', name, '\n ', e.message); process.exitCode = 1; }
  }
  console.log(passed + '/' + tests.length + ' playlist tests passed');
  process.exit(process.exitCode || 0);
})();
