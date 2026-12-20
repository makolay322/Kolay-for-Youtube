/* Unit test for content/speed.js and shared/speed-core.js:
 *  - B8: fullscreen <video> OSD host fallback & null body guard
 *  - O1: speed-core.js defaults & comboFromEvent parity with schema.js + manifest wiring
 *  - O3: lazy start()/stop() event listener lifecycle when enabled/sp_on toggles
 *   node tools/test-speed.js   -> exit 1 on failure */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');
const EXT = path.resolve(__dirname, '..', 'extension');

function loadInContext(files, ctx) {
  vm.createContext(ctx);
  for (const f of files) vm.runInContext(fs.readFileSync(path.join(EXT, f), 'utf8'), ctx, { filename: f });
  return ctx;
}

function makeNode(tag) {
  return {
    tagName: tag.toUpperCase(),
    children: [],
    parentElement: null,
    style: {},
    attrs: {},
    textContent: '',
    setAttribute(k, v) { this.attrs[k] = v; },
    appendChild(c) { c.parentElement = this; this.children.push(c); return c; },
    remove() {
      if (!this.parentElement) return;
      const i = this.parentElement.children.indexOf(this);
      if (i >= 0) this.parentElement.children.splice(i, 1);
      this.parentElement = null;
    },
  };
}

class FakeVideo {
  constructor(opts = {}) {
    this.tagName = 'VIDEO';
    this.paused = false; this.ended = false; this.readyState = 0;
    this.clientWidth = 640; this.clientHeight = 360;
    this.playbackRate = 1; this.preservesPitch = true;
    this.muted = false; this.loop = false; this.autoplay = false;
    this.duration = 120;
    this.currentSrc = 'https://example.com/v.mp4';
    this.children = [];
    Object.assign(this, opts);
  }
  appendChild(c) { this.children.push(c); return c; }
  getBoundingClientRect() { return { left: 0, top: 0, width: this.clientWidth, height: this.clientHeight }; }
}

function makeEnv(initialSettings, opts = {}) {
  const winListeners = {};
  const docListeners = {};
  const storageListeners = [];
  let qsaCalls = 0;
  let storageGetCalls = 0;
  const videos = opts.videos ? opts.videos.slice() : [new FakeVideo()];
  const vid = videos[0] || null;
  const bodyEl = makeNode('body');
  const htmlEl = makeNode('html');
  const fsContainer = makeNode('div');
  const store = Object.assign({ settings: Object.assign({}, initialSettings) }, opts.store || {});

  const ctx = {
    console, setTimeout, clearTimeout, HTMLVideoElement: FakeVideo,
    location: { hostname: 'example.com', href: 'https://example.com/v' },
    navigator: { language: 'en-US' },
    addEventListener(n, fn) { (winListeners[n] = winListeners[n] || []).push(fn); },
    removeEventListener(n, fn) { winListeners[n] = (winListeners[n] || []).filter((f) => f !== fn); },
    document: {
      body: bodyEl,
      documentElement: htmlEl,
      fullscreenElement: null,
      createElement: makeNode,
      addEventListener(n, fn) { (docListeners[n] = docListeners[n] || []).push(fn); },
      removeEventListener(n, fn) { docListeners[n] = (docListeners[n] || []).filter((f) => f !== fn); },
      querySelector(s) { return s === 'video' ? (videos[0] || null) : null; },
      querySelectorAll(s) { qsaCalls++; return s === 'video' ? videos.slice() : []; },
    },
    chrome: {
      i18n: { getUILanguage: () => 'en-US' },
      storage: {
        local: {
          get: async (k) => {
            storageGetCalls++;
            const keys = Array.isArray(k) ? k : [k];
            const out = {};
            for (const x of keys) if (x in store) out[x] = store[x];
            return out;
          },
          set: async (o) => { Object.assign(store, o); },
        },
        onChanged: { addListener(fn) { storageListeners.push(fn); } },
      },
    },
  };
  ctx.window = ctx;
  ctx.globalThis = ctx;

  loadInContext(['shared/speed-core.js', 'content/speed.js'], ctx);

  return {
    ctx, vid, videos, bodyEl, htmlEl, fsContainer, winListeners, docListeners, storageListeners,
    qsaCalls: () => qsaCalls,
    storageGetCalls: () => storageGetCalls,
    listenerCount: () => (winListeners.keydown || []).length +
      ['loadedmetadata', 'loadstart', 'playing'].reduce((n, k) => n + (docListeners[k] || []).length, 0),
    fireDoc: (type, target) => (docListeners[type] || []).slice().forEach((fn) => fn({ type, target })),
    press: (key) => (winListeners.keydown || []).forEach((fn) => fn({ key, target: null, preventDefault() {}, stopPropagation() {} })),
    emitSettings: (next) => {
      store.settings = Object.assign({}, next);
      storageListeners.forEach((fn) => fn({ settings: { newValue: store.settings } }, 'local'));
    },
  };
}

(async () => {
  let passed = 0;

  // O1: speed-core.js defaults & comboFromEvent match schema.js; manifest uses speed-core.js
  const schemaCtx = { window: null, globalThis: null };
  schemaCtx.window = schemaCtx; schemaCtx.globalThis = schemaCtx;
  loadInContext(['shared/schema.js'], schemaCtx);
  const coreCtx = { window: null, globalThis: null };
  coreCtx.window = coreCtx; coreCtx.globalThis = coreCtx;
  loadInContext(['shared/speed-core.js'], coreCtx);

  for (const [k, v] of Object.entries(coreCtx.YTX.SPEED_DEFAULTS)) {
    assert.strictEqual(v, schemaCtx.YTX.DEFAULTS[k], `SPEED_DEFAULTS.${k} drifted from schema.js`);
  }
  const comboCases = [
    { key: 'g' }, { key: 'G', shiftKey: true }, { key: ' ', ctrlKey: true },
    { key: 'ArrowUp', altKey: true, metaKey: true }, { key: 'Control' }, { key: 'Shift' }, { key: '+', shiftKey: true },
  ];
  for (const ev of comboCases) {
    assert.strictEqual(coreCtx.YTX.comboFromEvent(ev), schemaCtx.YTX.comboFromEvent(ev), 'comboFromEvent mismatch for ' + JSON.stringify(ev));
  }
  const manifest = JSON.parse(fs.readFileSync(path.join(EXT, 'manifest.json'), 'utf8'));
  const allSites = manifest.content_scripts.find((c) => c.matches.includes('http://*/*'));
  assert.deepStrictEqual(allSites.js, ['shared/speed-core.js', 'content/speed.js'], 'all-sites block must load speed-core.js, not full schema.js');
  passed++;

  // B8: OSD host fallback & null body guard
  const e1 = makeEnv({ enabled: true, sp_on: true, sp_osd: true, sp_pitch: true, sp_remember: false, sp_perSite: false, sp_preset: 1.5, sp_step: 0.25, sp_kPreset: 'G', sp_kReset: 'R', sp_kSlow: 'O', sp_kFast: 'P', ui_lang: 'en' });
  await new Promise((r) => setTimeout(r, 20));

  e1.ctx.document.fullscreenElement = e1.vid;
  e1.press('G');
  assert.strictEqual(e1.vid.playbackRate, 1.5);
  assert.strictEqual(e1.vid.children.length, 0, 'OSD must not append inside <video>');
  assert.strictEqual(e1.bodyEl.children.length, 1, 'OSD should fall back to document.body');
  passed++;

  e1.ctx.document.fullscreenElement = e1.fsContainer;
  e1.press('R');
  assert.strictEqual(e1.vid.playbackRate, 1);
  assert.strictEqual(e1.fsContainer.children.length, 1, 'OSD should mount inside non-video fullscreenElement');
  passed++;

  e1.ctx.document.fullscreenElement = null;
  e1.ctx.document.body = null;
  e1.press('P');
  assert.strictEqual(e1.vid.playbackRate, 1.25);
  assert.strictEqual(e1.htmlEl.children.length, 1, 'OSD should fall back to documentElement');
  passed++;

  e1.ctx.document.documentElement = null;
  e1.press('O');
  assert.strictEqual(e1.vid.playbackRate, 1);
  passed++;

  // O3: disabled at boot -> 0 listeners, 0 querySelectorAll('video'); toggle on/off dynamically adds/removes listeners
  const e2 = makeEnv({ enabled: true, sp_on: false });
  await new Promise((r) => setTimeout(r, 20));
  assert.strictEqual(e2.listenerCount(), 0, 'disabled speed.js must not attach listeners');
  assert.strictEqual(e2.qsaCalls(), 0, 'disabled speed.js must not scan videos on boot');
  passed++;

  e2.emitSettings({ enabled: true, sp_on: true, sp_preset: 2 });
  assert.strictEqual(e2.listenerCount(), 4, 'enabling sp_on must attach 4 listeners');
  e2.press('G');
  assert.strictEqual(e2.vid.playbackRate, 2);
  passed++;

  e2.emitSettings({ enabled: false, sp_on: true });
  assert.strictEqual(e2.listenerCount(), 0, 'disabling extension must remove all 4 listeners');
  assert.strictEqual(e2.bodyEl.children.length, 0, 'stopping speed.js must remove OSD element');
  passed++;

  // O3 (lazy start): page with no <video> makes 0 storage.get calls, 0 keydown, 0 storage.onChanged; wakes on first <video>
  const e3 = makeEnv(
    { enabled: true, sp_on: true, sp_remember: true, sp_preset: 1.75, sp_kPreset: 'G' },
    { videos: [], store: { ytxSpeed: 2 } }
  );
  await new Promise((r) => setTimeout(r, 20));
  assert.strictEqual(e3.storageGetCalls(), 0, 'no-video page must not read storage on boot');
  assert.strictEqual(e3.storageListeners.length, 0, 'no-video page must not register storage.onChanged');
  assert.strictEqual((e3.winListeners.keydown || []).length, 0, 'no-video page must not register keydown');

  const lateVid = new FakeVideo({ readyState: 1 });
  e3.videos.push(lateVid);
  e3.fireDoc('loadedmetadata', lateVid);
  await new Promise((r) => setTimeout(r, 20));
  assert(e3.storageGetCalls() > 0, 'first <video> must trigger lazy boot');
  assert.strictEqual(e3.storageListeners.length, 1, 'storage.onChanged registered after wake');
  assert.strictEqual((e3.winListeners.keydown || []).length, 1, 'keydown registered after wake');
  assert.strictEqual(lateVid.playbackRate, 2, 'remembered speed applied to waking video');
  passed++;

  // O3 (decorative video filter): skip muted+loop+autoplay, tiny <200x112, very short <10s, and YT hover preview
  const e4 = makeEnv(
    { enabled: true, sp_on: true, sp_remember: true, sp_pitch: true },
    { store: { ytxSpeed: 2 } }
  );
  await new Promise((r) => setTimeout(r, 20));
  const bgVid = new FakeVideo({ muted: true, loop: true, autoplay: true, currentSrc: 'bg.mp4' });
  const tinyVid = new FakeVideo({ clientWidth: 160, clientHeight: 90, currentSrc: 'tiny.mp4' });
  const shortVid = new FakeVideo({ duration: 5, currentSrc: 'short.mp4' });
  const previewVid = new FakeVideo({ currentSrc: 'prev.mp4', closest: (s) => (s === 'ytd-video-preview' ? {} : null) });
  const normalVid = new FakeVideo({ duration: 180, currentSrc: 'main.mp4' });
  const liveVid = new FakeVideo({ duration: Infinity, currentSrc: 'live.mp4' });
  for (const v of [bgVid, tinyVid, shortVid, previewVid, normalVid, liveVid]) e4.fireDoc('loadedmetadata', v);
  assert.strictEqual(bgVid.playbackRate, 1, 'muted+loop+autoplay decorative video must be skipped');
  assert.strictEqual(tinyVid.playbackRate, 1, 'tiny player (<200x112) must be skipped');
  assert.strictEqual(shortVid.playbackRate, 1, 'very short video (<10s) must be skipped');
  assert.strictEqual(previewVid.playbackRate, 1, 'YouTube hover preview must be skipped');
  assert.strictEqual(normalVid.playbackRate, 2, 'normal video must get remembered speed');
  assert.strictEqual(liveVid.playbackRate, 2, 'live stream (duration=Infinity) must get remembered speed');
  passed++;

  console.log(passed + '/10 tests passed');
  process.exit(0);
})();
