/* Unit test for content/enhancer.js: e_autoLoop symmetry & Shorts protection (B1)
 * and e_noAutoplay gesture discrimination & delayed play pause (B9).
 *   node tools/test-enhancer.js   -> exit 1 on failure */
const path = require('path');
const assert = require('assert');
const EXT = path.resolve(__dirname, '..', 'extension');

// --- Minimal DOM environment ---
const win = global;
win.window = win;
const docListeners = {};
const winListeners = {};
win.addEventListener = (n, fn) => (winListeners[n] = winListeners[n] || []).push(fn);
win.removeEventListener = (n, fn) => { winListeners[n] = (winListeners[n] || []).filter((f) => f !== fn); };

class FakeVideo {
  constructor() {
    this.loop = false;
    this.paused = false;
    this.volume = 1;
    this.muted = false;
    this.currentSrc = 'blob:v1';
    this.dataset = {};
    this.pauses = 0;
    this.classList = { contains: (c) => c === 'html5-main-video' };
  }
  pause() { this.paused = true; this.pauses++; }
  play() { this.paused = false; return Promise.resolve(); }
}
win.HTMLVideoElement = FakeVideo;

let videoEl = new FakeVideo();
let playerChild = { tagName: 'DIV' };
let outsideEl = { tagName: 'DIV' };
let inputEl = { tagName: 'INPUT', isContentEditable: false };
let playerEl = {
  focus() {},
  contains: (t) => t === playerEl || t === playerChild || t === videoEl,
};
let uiEls = {};
const store = {};
let storeSets = 0;
const logs = [];
const rootClasses = new Set();
const rootProps = {};
win.document = {
  hidden: false,
  documentElement: {
    classList: { toggle: (c, on) => (on ? rootClasses.add(c) : rootClasses.delete(c)), remove: (...cs) => cs.forEach((c) => rootClasses.delete(c)) },
    style: { setProperty: (k, v) => { rootProps[k] = v; }, removeProperty: (k) => { delete rootProps[k]; } },
  },
  getElementById: (id) => (id === 'movie_player' ? playerEl : null),
  querySelector: (sel) => {
    if (sel.includes('video')) return videoEl;
    if (sel in uiEls) return uiEls[sel];
    return null;
  },
  addEventListener: (n, fn) => (docListeners[n] = docListeners[n] || []).push(fn),
  removeEventListener: (n, fn) => { docListeners[n] = (docListeners[n] || []).filter((f) => f !== fn); },
};
win.location = { pathname: '/watch', search: '?v=AAA', href: 'https://www.youtube.com/watch?v=AAA' };
win.chrome = {
  storage: {
    local: {
      get: async (k) => (k in store ? { [k]: JSON.parse(JSON.stringify(store[k])) } : {}),
      set: async (o) => { storeSets++; Object.assign(store, JSON.parse(JSON.stringify(o))); },
    },
  },
};
win.BroadcastChannel = undefined;

let mod = null;
const navCbs = new Set();
win.YTX = {
  s: {
    enabled: true, e_volMode: 'off', e_volume: 100, e_quality: 'auto', e_premium: false,
    e_captions: 'off', e_captionLang: '', e_autoLoop: false, e_noAutonext: false,
    e_noAutoplay: false, e_noAutoplayList: false, e_autoTheater: false, e_expandDesc: false,
    e_focus: false, e_pauseHidden: false, e_resumeVisible: false, e_pauseOthers: false,
    h_cols: 0, h_accentOn: false, h_accent: '#ff0000', s_on: false, s_volUp: '', s_volDown: '', s_volStep: 5,
  },
  register: (m) => { mod = m; },
  isActive: () => true,
  onNav: (fn) => navCbs.add(fn),
  offNav: (fn) => navCbs.delete(fn),
  sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
  waitFor: async (fn, timeout, token) => {
    const end = Date.now() + Math.min(timeout, 250);
    while (Date.now() < end) {
      if (token && token.cancelled) return null;
      const v = fn();
      if (v) return v;
      await new Promise((r) => setTimeout(r, 15));
    }
    return null;
  },
  log: (...a) => logs.push(a),
  visible: (el) => !!(el && el._visible !== false),
  comboFromEvent: () => '',
  bridge: async () => null,
};

require(path.join(EXT, 'content/enhancer.js'));

const fireDoc = (type, ev) => (docListeners[type] || []).slice().forEach((fn) => fn(Object.assign({ type }, ev)));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

function reset() {
  mod.stop();
  videoEl = new FakeVideo();
  uiEls = {};
  for (const k of Object.keys(store)) delete store[k];
  storeSets = 0;
  logs.length = 0;
  win.location.pathname = '/watch';
  win.location.search = '?v=AAA';
  win.location.href = 'https://www.youtube.com/watch?v=AAA';
  Object.assign(YTX.s, {
    e_volMode: 'off', e_volume: 100, e_autoLoop: false, e_noAutonext: false,
    e_noAutoplay: false, e_noAutoplayList: false, e_autoTheater: false, e_expandDesc: false,
  });
}

test('e_autoLoop: start() enables loop on /watch and marks ownership in dataset', async () => {
  YTX.s.e_autoLoop = true;
  await mod.start();
  assert.strictEqual(videoEl.loop, true);
  assert.strictEqual(videoEl.dataset.ytxLoop, '1');
});

test('e_autoLoop: update() toggles loop symmetrically on an open /watch video', async () => {
  await mod.start();
  assert.strictEqual(videoEl.loop, false);
  YTX.s.e_autoLoop = true;
  mod.update();
  assert.strictEqual(videoEl.loop, true);
  assert.strictEqual(videoEl.dataset.ytxLoop, '1');
  YTX.s.e_autoLoop = false;
  mod.update();
  assert.strictEqual(videoEl.loop, false);
  assert.strictEqual(videoEl.dataset.ytxLoop, undefined);
});

test('e_autoLoop: reload with setting off clears loop previously set by extension', async () => {
  videoEl.loop = true;
  videoEl.dataset.ytxLoop = '1';
  YTX.s.e_autoLoop = false;
  await mod.start();
  assert.strictEqual(videoEl.loop, false);
  assert.strictEqual(videoEl.dataset.ytxLoop, undefined);
});

test('e_autoLoop: user-enabled loop (no dataset.ytxLoop) is preserved on update() and stop()', async () => {
  videoEl.loop = true;
  YTX.s.e_autoLoop = false;
  await mod.start();
  assert.strictEqual(videoEl.loop, true);
  mod.update();
  assert.strictEqual(videoEl.loop, true);
  mod.stop();
  assert.strictEqual(videoEl.loop, true);
});

test('e_autoLoop: stop() turns off extension-owned loop', async () => {
  YTX.s.e_autoLoop = true;
  await mod.start();
  assert.strictEqual(videoEl.loop, true);
  mod.stop();
  assert.strictEqual(videoEl.loop, false);
  assert.strictEqual(videoEl.dataset.ytxLoop, undefined);
});

test('e_autoLoop: Shorts natural loop is untouched on start(), update() and stop()', async () => {
  win.location.pathname = '/shorts/abc12345678';
  win.location.href = 'https://www.youtube.com/shorts/abc12345678';
  videoEl.loop = true;
  YTX.s.e_autoLoop = true;
  await mod.start();
  assert.strictEqual(videoEl.dataset.ytxLoop, undefined);
  assert.strictEqual(videoEl.loop, true);
  YTX.s.e_autoLoop = false;
  mod.update();
  assert.strictEqual(videoEl.loop, true);
  mod.stop();
  assert.strictEqual(videoEl.loop, true);
});

test('e_autoLoop: SPA loadedmetadata applies loop on /watch', async () => {
  YTX.s.e_autoLoop = true;
  await mod.start();
  videoEl.loop = false;
  delete videoEl.dataset.ytxLoop;
  videoEl.currentSrc = 'blob:v2';
  fireDoc('loadedmetadata', { target: videoEl });
  assert.strictEqual(videoEl.loop, true);
  assert.strictEqual(videoEl.dataset.ytxLoop, '1');
});

test('e_noAutoplay: outside click and unrelated keys do not count as user play; delayed play is paused', async () => {
  YTX.s.e_noAutoplay = true;
  videoEl.paused = true;
  await mod.start();
  fireDoc('pointerdown', { target: outsideEl });
  fireDoc('keydown', { target: outsideEl, key: 'ArrowDown', code: 'ArrowDown' });
  fireDoc('keydown', { target: inputEl, key: ' ', code: 'Space' });
  assert.strictEqual(videoEl.dataset.ytxUserPlayed, undefined);
  // Slow connection: video starts playing after initial timers
  videoEl.paused = false;
  fireDoc('play', { target: videoEl });
  assert.strictEqual(videoEl.paused, true);
});

test('e_noAutoplay: click inside #movie_player marks user play and allows playback', async () => {
  YTX.s.e_noAutoplay = true;
  videoEl.paused = false;
  await mod.start();
  fireDoc('pointerdown', { target: playerChild });
  assert.strictEqual(videoEl.dataset.ytxUserPlayed, '1');
  await sleep(70);
  assert.strictEqual(videoEl.paused, false);
});

test('e_noAutoplay: Space or K key marks user play and allows playback', async () => {
  YTX.s.e_noAutoplay = true;
  videoEl.paused = false;
  await mod.start();
  fireDoc('keydown', { target: outsideEl, key: 'k', code: 'KeyK' });
  assert.strictEqual(videoEl.dataset.ytxUserPlayed, '1');
  await sleep(70);
  assert.strictEqual(videoEl.paused, false);
});

test('e_noAutoplay: playlist exception skips pausing when ?list= is present', async () => {
  win.location.search = '?v=AAA&list=PL123';
  win.location.href = 'https://www.youtube.com/watch?v=AAA&list=PL123';
  YTX.s.e_noAutoplay = true;
  YTX.s.e_noAutoplayList = true;
  videoEl.paused = false;
  await mod.start();
  await sleep(70);
  assert.strictEqual(videoEl.paused, false);
});

test('B2 e_volMode=remember: slider volumechange updates remembered volume for next video (debounced)', async () => {
  store.ytxState = { volume: 80 };
  YTX.s.e_volMode = 'remember';
  await mod.start();
  assert.strictEqual(Math.round(videoEl.volume * 100), 80);

  // User drags YouTube volume slider to 40%
  const setsBefore = storeSets;
  videoEl.volume = 0.4;
  fireDoc('volumechange', { target: videoEl });
  assert.strictEqual(storeSets, setsBefore, 'volumechange save should be debounced');

  // Mute toggle must not overwrite remembered volume
  videoEl.muted = true;
  fireDoc('volumechange', { target: videoEl });
  videoEl.muted = false;

  await sleep(350);
  assert.strictEqual(store.ytxState.volume, 40, 'debounced saveState should persist 40');

  // Next video loads: should restore 40%, not old 80%
  videoEl.volume = 1;
  videoEl.currentSrc = 'blob:v2';
  fireDoc('loadedmetadata', { target: videoEl });
  assert.strictEqual(Math.round(videoEl.volume * 100), 40);
});

test('B3 waitFor UI actions: delayed autonext, theater and expandDescription buttons are clicked', async () => {
  YTX.s.e_noAutonext = true;
  YTX.s.e_autoTheater = true;
  YTX.s.e_expandDesc = true;
  await mod.start();

  const autonav = { clicked: 0, getAttribute: (k) => (k === 'aria-checked' ? 'true' : null), click() { this.clicked++; } };
  const flexy = { hasAttribute: () => false };
  const sizeBtn = { clicked: 0, click() { this.clicked++; } };
  const expandBtn = { clicked: 0, _visible: true, click() { this.clicked++; } };

  await sleep(40);
  uiEls['.ytp-autonav-toggle-button'] = autonav;
  uiEls['ytd-watch-flexy'] = flexy;
  uiEls['.ytp-size-button'] = sizeBtn;
  uiEls['tp-yt-paper-button#expand'] = expandBtn;

  await sleep(60);
  assert.strictEqual(autonav.clicked, 1, 'delayed autonav button should be clicked');
  assert.strictEqual(sizeBtn.clicked, 1, 'delayed theater button should be clicked');
  assert.strictEqual(expandBtn.clicked, 1, 'delayed expand button should be clicked');
});

test('B3 waitFor UI actions: already-desired state is not clicked and stop() cancels pending waits', async () => {
  YTX.s.e_noAutonext = true;
  YTX.s.e_autoTheater = true;
  const autonav = { clicked: 0, getAttribute: (k) => (k === 'aria-checked' ? 'false' : null), click() { this.clicked++; } };
  const flexy = { hasAttribute: (k) => k === 'theater' };
  const sizeBtn = { clicked: 0, click() { this.clicked++; } };
  uiEls['.ytp-autonav-toggle-button'] = autonav;
  uiEls['ytd-watch-flexy'] = flexy;
  uiEls['.ytp-size-button'] = sizeBtn;
  await mod.start();
  await sleep(40);
  assert.strictEqual(autonav.clicked, 0, 'autonav already off must not be clicked');
  assert.strictEqual(sizeBtn.clicked, 0, 'already in theater must not be clicked');

  // Pending wait cancelled by stop()
  mod.stop();
  uiEls = {};
  YTX.s.e_expandDesc = true;
  await mod.start();
  mod.stop();
  const lateExpand = { clicked: 0, _visible: true, click() { this.clicked++; } };
  uiEls['tp-yt-paper-button#expand'] = lateExpand;
  await sleep(50);
  assert.strictEqual(lateExpand.clicked, 0, 'stop() must cancel pending waitFor actions');
});

test('B3 dedupe: applyDefaults runs once per video across start(), loadedmetadata and onNav', async () => {
  await mod.start();
  assert.strictEqual(logs.filter((a) => a[0] === 'enhancer: applyDefaults').length, 1);

  // Same video fires loadedmetadata + onNav: must not re-run applyDefaults
  fireDoc('loadedmetadata', { target: videoEl });
  navCbs.forEach((fn) => fn());
  await sleep(650);
  assert.strictEqual(logs.filter((a) => a[0] === 'enhancer: applyDefaults').length, 1, 'duplicate applyDefaults on same video');

  // Navigate to a new video: must run once
  win.location.search = '?v=BBB';
  win.location.href = 'https://www.youtube.com/watch?v=BBB';
  videoEl.currentSrc = 'blob:v2';
  fireDoc('loadedmetadata', { target: videoEl });
  navCbs.forEach((fn) => fn());
  await sleep(650);
  assert.strictEqual(logs.filter((a) => a[0] === 'enhancer: applyDefaults').length, 2, 'new video should run applyDefaults once');
});

(async () => {
  let passed = 0;
  for (const [name, fn] of tests) {
    reset();
    try { await fn(); passed++; } catch (e) { console.error('FAIL', name, '\n ', e.message); process.exitCode = 1; }
  }
  mod.stop();
  console.log(passed + '/' + tests.length + ' tests passed');
  process.exit(process.exitCode || 0);
})();
