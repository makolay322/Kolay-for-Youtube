/* Unit test for content/gemini.js: storage removal timing, attach fallback chain (single + batch),
 * sendButton() exclusion of mic/upload/tool buttons, and STUCK_MS timeout (B4).
 *   node tools/test-gemini.js   -> exit 1 on failure */
const path = require('path');
const assert = require('assert');
const EXT = path.resolve(__dirname, '..', 'extension');

console.warn = () => {};
const win = global;
win.window = win;
win.top = win;

// --- Minimal DOM & browser APIs ---
const store = {};
const removedKeys = [];
win.chrome = {
  runtime: { getManifest: () => ({ version: 'test' }) },
  storage: {
    local: {
      get: async (k) => { const o = {}; (Array.isArray(k) ? k : [k]).forEach((x) => { if (x in store) o[x] = JSON.parse(JSON.stringify(store[x])); }); return o; },
      set: async (o) => { Object.assign(store, JSON.parse(JSON.stringify(o))); },
      remove: async (k) => { (Array.isArray(k) ? k : [k]).forEach((x) => { removedKeys.push(x); delete store[x]; }); },
    },
    onChanged: { addListener() {} },
  },
};

function makeEl(tag, attrs = {}) {
  const el = {
    tagName: tag.toUpperCase(),
    attrs: Object.assign({}, attrs),
    style: {},
    children: [],
    parentElement: null,
    offsetParent: {},
    disabled: false,
    _text: '',
    listeners: {},
    clicked: 0,
    focused: false,
    get textContent() {
      if (this.children.length) return this.children.map((c) => c.textContent).join('\n');
      return this._text;
    },
    set textContent(v) { this._text = String(v); this.children = []; },
    getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; },
    setAttribute(k, v) { this.attrs[k] = String(v); },
    appendChild(c) { c.parentElement = this; this.children.push(c); return c; },
    replaceChildren(frag) { this.children = []; for (const c of frag.children || []) this.appendChild(c); },
    remove() { if (this.parentElement) this.parentElement.children = this.parentElement.children.filter((x) => x !== this); this.parentElement = null; },
    focus() { this.focused = true; },
    click() { this.clicked++; },
    addEventListener(n, fn) { (this.listeners[n] = this.listeners[n] || []).push(fn); },
    dispatchEvent(ev) { (this.listeners[ev.type] || []).forEach((fn) => fn(ev)); return true; },
    closest() { return null; },
    querySelector() { return null; },
    querySelectorAll() { return []; },
  };
  return el;
}

class FakeDataTransfer {
  constructor() { this.files = []; this.items = { add: (f) => this.files.push(f) }; }
}
class FakeFile {
  constructor(parts, name, opts) { this.parts = parts; this.name = name; this.type = opts && opts.type; }
}
class FakeEvent {
  constructor(type, init = {}) { this.type = type; Object.assign(this, init); }
}
win.DataTransfer = FakeDataTransfer;
win.File = FakeFile;
win.Event = FakeEvent;
win.InputEvent = FakeEvent;
win.ClipboardEvent = FakeEvent;
win.KeyboardEvent = FakeEvent;

let editorEl = null, fileInputEl = null, dialogEl = null, previewCount = 0;
let sendButtons = [], areaButtons = [];
const rootEl = makeEl('html');

function queryOne(sel) {
  if (sel.includes('ql-editor') || sel.includes('contenteditable')) return editorEl;
  if (sel.includes('input[type="file"]')) return fileInputEl;
  if (sel.includes('dialog')) return dialogEl;
  return null;
}
function queryAll(sel) {
  if (sel.includes('file-preview') || sel.includes('uploader-file-preview')) return new Array(previewCount).fill({});
  if (sel.includes('send-button') || sel.includes('aria-label*=')) return sendButtons;
  return [];
}

win.document = {
  documentElement: rootEl,
  referrer: '',
  createElement: (tag) => makeEl(tag),
  createDocumentFragment: () => ({ children: [], appendChild(c) { this.children.push(c); return c; } }),
  querySelector: queryOne,
  querySelectorAll: queryAll,
};
win.location = { hash: '' };
win.sessionStorage = { getItem: () => null, setItem() {} };
Object.defineProperty(win, 'navigator', { value: { clipboard: { writeText: async () => {} } }, configurable: true });

win.__ytxGeminiTest = {};
require(path.join(EXT, 'content/gemini.js'));
const G = win.__ytxGeminiTest;

function makeButton(opts = {}) {
  const b = makeEl('button', opts.attrs || {});
  b.disabled = !!opts.disabled;
  b.offsetParent = opts.hidden ? null : {};
  if (opts.icon) {
    const ic = makeEl('mat-icon', { fonticon: opts.icon });
    b.querySelector = (s) => (s.includes('mat-icon') ? ic : null);
  }
  return b;
}

function makeEditor(withArea) {
  const ed = makeEl('div', { contenteditable: 'true' });
  if (withArea) {
    const area = { querySelectorAll: () => areaButtons };
    ed.closest = () => area;
  }
  return ed;
}

function reset() {
  G.reset();
  Object.assign(G.T, {
    poll: 5, editor: 40, attachWait: 25, dialogWait: 40, dialogPreview: 15,
    afterAttach: 5, fillVerify: 10, fillRetry: 5, beforeSend: 5, send: 30, enterVerify: 10, stuck: 40,
  });
  editorEl = null; fileInputEl = null; dialogEl = null; previewCount = 0;
  sendButtons = []; areaButtons = [];
  removedKeys.length = 0;
  for (const k of Object.keys(store)) delete store[k];
}

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

test('deliver(): does not remove storage record before editor appears / fillVerified completes', async () => {
  const key = 'ytxGemini:tok1';
  store[key] = { state: 'ready', kind: 'single', prompt: 'The attached text file is the transcript.', transcript: 'hello', autoSend: false };
  const p = G.deliver(store[key], key);
  await new Promise((r) => setTimeout(r, 15));
  // Still waiting for editor: record MUST still exist in storage (survives sign-in redirect)
  assert(key in store, 'record was removed too early while waiting for editor');
  editorEl = makeEditor(false);
  editorEl.addEventListener('paste', () => { previewCount = 1; });
  await p;
  assert(!(key in store), 'record should be removed after fillVerified succeeds');
  assert.strictEqual(store.ytxGeminiHealth.editor, true);
  assert.strictEqual(store.ytxGeminiHealth.attach, true);
  assert.strictEqual(store.ytxGeminiHealth.fill, true);
});

test('deliver(): removes storage record on terminal gemini_editor_missing error', async () => {
  const key = 'ytxGemini:tok2';
  store[key] = { state: 'ready', kind: 'single', prompt: 'Prompt text', autoSend: false };
  await G.deliver(store[key], key);
  assert(!(key in store), 'record should be cleaned up on terminal error');
  assert.strictEqual(store.ytxGeminiLast.stage, 'gemini_editor_missing');
  assert(G.getBanner(), 'manual fallback banner should be shown');
});

test('attach fallback: paste fails -> input[type=file] succeeds -> autoSend clicks sendButton', async () => {
  const key = 'ytxGemini:tok3';
  editorEl = makeEditor(false);
  fileInputEl = makeEl('input');
  fileInputEl.addEventListener('change', () => { previewCount = 1; });
  const sendBtn = makeButton({ attrs: { 'aria-label': 'Send message' } });
  sendButtons = [sendBtn];
  const rec = { state: 'ready', kind: 'single', prompt: 'The attached text file is the transcript of a video.', transcript: 'abc def', autoSend: true };
  store[key] = rec;
  await G.deliver(rec, key);
  assert.strictEqual(store.ytxGeminiHealth.attach, true);
  assert.strictEqual(store.ytxGeminiHealth.send, true);
  assert.strictEqual(sendBtn.clicked, 1);
  assert.strictEqual(G.getBanner(), null);
});

test('attach fallback (single): both paste and file input fail -> inline transcript with clean prefix', async () => {
  const key = 'ytxGemini:tok4';
  editorEl = makeEditor(false);
  const rec = {
    state: 'ready', kind: 'single',
    prompt: 'The attached text file is the transcript of a YouTube video.',
    transcript: 'hello world', autoSend: false,
  };
  store[key] = rec;
  await G.deliver(rec, key);
  assert.strictEqual(store.ytxGeminiHealth.attach, false);
  assert(editorEl.textContent.startsWith('The text below the line "--- TRANSCRIPT ---" is the transcript of a YouTube video.'), editorEl.textContent);
  assert(editorEl.textContent.includes('\n\n--- TRANSCRIPT ---\nhello world'), editorEl.textContent);
});

test('attach fallback (batch): rewrites batch intro cleanly without broken grammar', async () => {
  const key = 'ytxGemini:tok5';
  editorEl = makeEditor(false);
  const rec = {
    state: 'ready', kind: 'batch',
    prompt: 'The attached text file holds the transcripts of 3 YouTube videos, each starting with a line "=== VIDEO n ===".',
    transcript: '=== VIDEO 1 ===\nalpha', autoSend: false,
  };
  store[key] = rec;
  await G.deliver(rec, key);
  assert(
    editorEl.textContent.startsWith('The text below the line "--- TRANSCRIPT ---" contains the transcripts of 3 YouTube videos'),
    editorEl.textContent
  );
  assert(!editorEl.textContent.includes('---" holds'), 'broken batch prefix remained');
});

test('attach fallback (long transcript): truncates to BOX_LIMIT, shows banner, does not auto-send', async () => {
  const key = 'ytxGemini:tok6';
  editorEl = makeEditor(false);
  const sendBtn = makeButton({ attrs: { 'aria-label': 'Send' } });
  sendButtons = [sendBtn];
  const rec = {
    state: 'ready', kind: 'single',
    prompt: 'The attached text file is the transcript.',
    transcript: 'x'.repeat(G.BOX_LIMIT + 5000), autoSend: true,
  };
  store[key] = rec;
  await G.deliver(rec, key);
  assert.strictEqual(sendBtn.clicked, 0, 'truncated inline fallback must not auto-send');
  assert(G.getBanner() && /only the first \d+%/.test(G.getBanner().textContent), G.getBanner() && G.getBanner().textContent);
});

test('sendButton() fallback rejects mic, upload, tools and unknown buttons; accepts send-labelled or send-icon only', () => {
  editorEl = makeEditor(true);
  sendButtons = [];
  areaButtons = [
    makeButton({ attrs: { 'aria-label': 'Upload file' }, icon: 'add' }),
    makeButton({ attrs: { 'aria-label': 'Tools' }, icon: 'tune' }),
    makeButton({ attrs: { 'aria-label': 'Use microphone' }, icon: 'mic' }),
    makeButton({ attrs: { 'aria-label': 'Deep Research' } }),
    makeButton({}),
  ];
  assert.strictEqual(G.sendButton(), null, 'should never pick mic/upload/tools/unknown buttons');

  const iconSendBtn = makeButton({ icon: 'send' });
  areaButtons.push(iconSendBtn);
  assert.strictEqual(G.sendButton(), iconSendBtn, 'should pick send-icon button in same input-area');

  const submitBtn = makeButton({ attrs: { 'aria-label': 'Submit prompt' } });
  areaButtons.push(submitBtn);
  assert.strictEqual(G.sendButton(), submitBtn, 'should pick send/submit-labelled button in same input-area');
});

test('deliver() autoSend does not click non-send buttons and falls back to noSend banner', async () => {
  const key = 'ytxGemini:tok_nosend';
  editorEl = makeEditor(true);
  sendButtons = [];
  const micBtn = makeButton({ attrs: { 'aria-label': 'Use microphone' }, icon: 'mic' });
  const toolsBtn = makeButton({ attrs: { 'aria-label': 'Tools' }, icon: 'tune' });
  const researchBtn = makeButton({ attrs: { 'aria-label': 'Deep Research' } });
  areaButtons = [micBtn, toolsBtn, researchBtn];
  const rec = { state: 'ready', kind: 'single', prompt: 'Summarize this video.', autoSend: true };
  store[key] = rec;
  await G.deliver(rec, key);
  assert.strictEqual(micBtn.clicked, 0, 'mic button must not be clicked');
  assert.strictEqual(toolsBtn.clicked, 0, 'tools button must not be clicked');
  assert.strictEqual(researchBtn.clicked, 0, 'unknown button must not be clicked');
  assert.strictEqual(store.ytxGeminiHealth.send, false);
  assert.strictEqual(store.ytxGeminiLast.stage, 'send_not_found');
  assert(G.getBanner() && /send button was not found/.test(G.getBanner().textContent), G.getBanner() && G.getBanner().textContent);
});

test('STUCK_MS timeout shows stuck banner, records youtube_stuck and drops record', async () => {
  const key = 'ytxGemini:tok7';
  store[key] = { state: 'loading', ts: Date.now(), lang: 'en' };
  G.handle(store[key], key);
  assert(G.getBanner() && /fetching the transcript/.test(G.getBanner().textContent));
  await new Promise((r) => setTimeout(r, 60));
  assert.strictEqual(store.ytxGeminiLast.stage, 'youtube_stuck');
  assert(G.getBanner() && /did not send the transcript/.test(G.getBanner().textContent));
  assert(!(key in store), 'stuck record should be removed');
});

(async () => {
  let passed = 0;
  for (const [name, fn] of tests) {
    reset();
    try { await fn(); passed++; } catch (e) { console.error('FAIL', name, '\n ', e.message); process.exitCode = 1; }
  }
  console.log(passed + '/' + tests.length + ' tests passed');
  process.exit(process.exitCode || 0);
})();
