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
const rootClasses = new Set();
const rootProps = {};
win.document = {
  hidden: false,
  documentElement: {
    classList: { toggle: (c, on) => (on ? rootClasses.add(c) : rootClasses.delete(c)), remove: (...cs) => cs.forEach((c) => rootClasses.delete(c)) },
    style: { setProperty: (k, v) => { rootProps[k] = v; }, removeProperty: (k) => { delete rootProps[k]; } },
  },
  getElementById: (id) => (id === 'movie_player' ? playerEl : null),
  querySelector: (sel) => (sel.includes('video') ? videoEl : null),
  addEventListener: (n, fn) => (docListeners[n] = docListeners[n] || []).push(fn),
  removeEventListener: (n, fn) => { docListeners[n] = (docListeners[n] || []).filter((f) => f !== fn); },
};
win.location = { pathname: '/watch', search: '?v=AAA', href: 'https://www.youtube.com/watch?v=AAA' };
win.chrome = { storage: { local: { get: async () => ({}), set: async () => {} } } };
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
  visible: () => true,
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
  win.location.pathname = '/watch';
  win.location.search = '?v=AAA';
  win.location.href = 'https://www.youtube.com/watch?v=AAA';
  Object.assign(YTX.s, { e_autoLoop: false, e_noAutoplay: false, e_noAutoplayList: false });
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
