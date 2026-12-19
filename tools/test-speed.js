/* Unit test for content/speed.js: fullscreen <video> OSD host fallback & null body guard (B8).
 *   node tools/test-speed.js   -> exit 1 on failure */
const path = require('path');
const assert = require('assert');
const EXT = path.resolve(__dirname, '..', 'extension');

const win = global;
win.window = win;
const winListeners = {};
win.addEventListener = (n, fn) => (winListeners[n] = winListeners[n] || []).push(fn);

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
  };
}

class FakeVideo {
  constructor() {
    this.tagName = 'VIDEO';
    this.paused = false; this.ended = false; this.readyState = 0;
    this.clientWidth = 640; this.clientHeight = 360;
    this.playbackRate = 1; this.preservesPitch = true;
    this.children = [];
  }
  appendChild(c) { this.children.push(c); return c; }
  getBoundingClientRect() { return { left: 0, top: 0 }; }
}
win.HTMLVideoElement = FakeVideo;

const vid = new FakeVideo();
const bodyEl = makeNode('body');
const htmlEl = makeNode('html');
const fsContainer = makeNode('div');

win.document = {
  body: bodyEl,
  documentElement: htmlEl,
  fullscreenElement: null,
  createElement: makeNode,
  addEventListener() {},
  querySelectorAll: (s) => (s === 'video' ? [vid] : []),
};
win.location = { hostname: 'example.com', href: 'https://example.com/v' };
win.chrome = {
  i18n: { getUILanguage: () => 'en-US' },
  storage: {
    local: { get: async () => ({}), set: async () => {} },
    onChanged: { addListener() {} },
  },
};
win.YTX = {
  STORE_KEY: 'settings',
  DEFAULTS: { enabled: true, sp_on: true, sp_osd: true, sp_pitch: true, sp_remember: false, sp_perSite: false, sp_preset: 1.5, sp_step: 0.25, sp_kPreset: 'G', sp_kReset: 'R', sp_kSlow: 'O', sp_kFast: 'P', ui_lang: 'en' },
  loadSettings: async () => Object.assign({}, win.YTX.DEFAULTS),
  comboFromEvent: (e) => e.key.toUpperCase(),
};

require(path.join(EXT, 'content/speed.js'));

const press = (key) => (winListeners.keydown || []).forEach((fn) => fn({ key, target: null, preventDefault() {}, stopPropagation() {} }));

(async () => {
  await new Promise((r) => setTimeout(r, 20)); // allow boot() to complete
  let passed = 0;

  // 1. Fullscreen <video> itself -> OSD mounts to document.body, never as a child of <video>
  win.document.fullscreenElement = vid;
  press('G');
  assert.strictEqual(vid.playbackRate, 1.5);
  assert.strictEqual(vid.children.length, 0, 'OSD must not append inside <video>');
  assert.strictEqual(bodyEl.children.length, 1, 'OSD should fall back to document.body');
  passed++;

  // 2. Fullscreen container <div> -> OSD mounts inside container
  win.document.fullscreenElement = fsContainer;
  press('R');
  assert.strictEqual(vid.playbackRate, 1);
  assert.strictEqual(fsContainer.children.length, 1, 'OSD should mount inside non-video fullscreenElement');
  passed++;

  // 3. No body and no fullscreenElement -> falls back to documentElement without throwing
  win.document.fullscreenElement = null;
  win.document.body = null;
  press('P');
  assert.strictEqual(vid.playbackRate, 1.25);
  assert.strictEqual(htmlEl.children.length, 1, 'OSD should fall back to documentElement');
  passed++;

  // 4. Both body and documentElement null -> no throw
  win.document.documentElement = null;
  press('O');
  assert.strictEqual(vid.playbackRate, 1);
  passed++;

  console.log(passed + '/4 tests passed');
  process.exit(0);
})();
