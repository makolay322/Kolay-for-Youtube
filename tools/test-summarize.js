/* Unit test for the Gemini summary (YouTube side) with fake YouTube answers: transcript fallback chain,
 * error messages, time limits, cancel, and the hand-off record for the Gemini tab.
 * Loads content/summarize.js in Node with a minimal window/document/chrome stub; no network.
 *   node tools/test-summarize.js   -> exit 1 on failure */
const path = require('path');
const fs = require('fs');
const assert = require('assert');
const EXT = path.resolve(__dirname, '..', 'extension');

// --- Minimal page environment ---
console.warn = () => {}; // the module logs every failed stage; expected here
const win = global;
win.window = win;
const store = {};
win.chrome = {
  i18n: { getUILanguage: () => 'en-US' },
  runtime: { getManifest: () => ({ version: 'test' }) },
  storage: { local: {
    get: async (k) => { const o = {}; (Array.isArray(k) ? k : [k]).forEach((x) => { if (x in store) o[x] = JSON.parse(JSON.stringify(store[x])); }); return o; },
    set: async (o) => { Object.assign(store, JSON.parse(JSON.stringify(o))); },
    remove: async (k) => { (Array.isArray(k) ? k : [k]).forEach((x) => delete store[x]); },
  } },
};
const opened = [];
function el(tag) {
  const e = {
    tagName: tag.toUpperCase(), children: [], style: {}, dataset: {}, listeners: {}, text: '', disabled: false,
    get textContent() { return this.text; }, set textContent(v) { this.text = v; this.children = []; }, // like the DOM: clears the children
    classList: { set: new Set(), add(c) { this.set.add(c); }, remove(c) { this.set.delete(c); }, toggle(c, on) { if (on) this.set.add(c); else this.set.delete(c); }, contains(c) { return this.set.has(c); } },
    appendChild(c) { this.children.push(c); return c; }, append(...c) { this.children.push(...c); },
    remove() { const i = win.document.body.children.indexOf(this); if (i >= 0) win.document.body.children.splice(i, 1); },
    addEventListener(n, fn) { this.listeners[n] = fn; }, setAttribute() {}, getAttribute() { return null; },
    click() { if (this.disabled) return; if (this.tagName === 'A') opened.push(this.href); else if (this.listeners.click) this.listeners.click({ preventDefault() {}, stopPropagation() {} }); },
  };
  return e;
}
let domQuery = () => null, domQueryAll = () => [];
const docListeners = {};
win.document = {
  body: el('body'), documentElement: el('html'), title: 'Video - YouTube',
  createElement: el, createElementNS: (ns, t) => el(t),
  querySelector: (s) => domQuery(s), querySelectorAll: (s) => domQueryAll(s),
  addEventListener(n, fn) { (docListeners[n] = docListeners[n] || []).push(fn); },
  removeEventListener(n, fn) { if (docListeners[n]) docListeners[n] = docListeners[n].filter((f) => f !== fn); },
  execCommand: () => false,
};
win.location = { pathname: '/watch', search: '?v=AAAAAAAAAAA', hash: '' };
win.history = { replaceState() {} };
let clip = null;
Object.defineProperty(win, 'navigator', { value: { language: 'en-US', clipboard: { writeText: async (t) => { clip = t; } } }, configurable: true });
win.addEventListener = () => {}; win.removeEventListener = () => {};
const toastText = () => { const t = win.document.body.children.find((c) => c.className === 'ytx-gem-toast'); return t ? t.children.map((c) => c.textContent).join(' | ') : ''; };
const toastButton = () => { const t = win.document.body.children.find((c) => c.className === 'ytx-gem-toast'); return t && t.children.find((c) => c.tagName === 'BUTTON'); };

// --- Fake YouTube ---
// answers[stage] for the player endpoint: { status, tracks: [{ languageCode, kind, baseUrl }], live } | 'http403' | 'neterr' | 'hang'
// timed[baseUrl]: XML string | 'hang'
let answers = {}, timed = {}, pageAnswer = null, playerInfo = null, delayMs = 0;
let fetchedUrls = [], activeFetches = 0, maxActiveFetches = 0;
const CLIENT_OF = { ANDROID: 'android', IOS: 'ios', TVHTML5: 'tv' };
const hang = (opts) => new Promise((res, rej) => { if (opts && opts.signal) opts.signal.addEventListener('abort', () => rej(Object.assign(new Error('aborted'), { name: 'AbortError' }))); });
win.fetch = async (url, opts) => {
  fetchedUrls.push(String(url));
  activeFetches++; if (activeFetches > maxActiveFetches) maxActiveFetches = activeFetches;
  try {
    if (delayMs) await new Promise((r) => setTimeout(r, delayMs));
    if (String(url).includes('/youtubei/v1/player')) {
      const body = JSON.parse(opts.body);
      const name = CLIENT_OF[body.context.client.clientName];
      const a = (answers[body.videoId] && answers[body.videoId][name]) || answers[name] || { status: 'OK', tracks: [] };
      if (a === 'http403') return new Response('{}', { status: 403 });
      if (a === 'neterr') throw new TypeError('Failed to fetch');
      if (a === 'hang') return hang(opts);
      return new Response(JSON.stringify({
        playabilityStatus: { status: a.status },
        videoDetails: { videoId: body.videoId, isLive: !!a.live, isLiveContent: !!(a.live || a.ended) },
        captions: a.tracks.length ? { playerCaptionsTracklistRenderer: { captionTracks: a.tracks } } : undefined,
      }), { status: 200 });
    }
    const x = timed[url];
    if (x === 'hang') return hang(opts);
    return new Response(x || '', { status: 200 });
  } finally {
    activeFetches--;
  }
};
const YT_TT = (q) => 'https://www.youtube.com/api/timedtext?' + q;
const XML = (words) => '<transcript>' + words.map((w, i) => `<text start="${i * 20}" dur="2">${w}</text>`).join('') + '</transcript>';
const track = (lang, url, kind) => ({ languageCode: lang, baseUrl: url, kind });

// --- YTX stub (what core.js provides) ---
let mod = null;
win.YTX = {
  s: { enabled: true, ui_lang: 'en', g_timestamps: false, g_template: 'summary', g_lang: 'ui', g_autoSend: true, g_account: 0, g_key: '' },
  __test: {},
  register: (m) => { mod = m; },
  onMutate() {}, offMutate() {}, onNav() {}, offNav() {},
  sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
  waitFor: async (fn, timeout, token) => { const end = Date.now() + timeout; while (Date.now() < end) { if (token && token.cancelled) return null; const v = fn(); if (v) return v; await new Promise((r) => setTimeout(r, 5)); } return null; },
  comboFromEvent: () => '',
  bridge: async (cmd) => (cmd === 'getCaptionTracks' ? pageAnswer : cmd === 'getInfo' ? playerInfo : null),
};
const src = fs.readFileSync(path.join(EXT, 'content/summarize.js'), 'utf8');
require(path.join(EXT, 'content/summarize.js'));
const H = YTX.__test;
H.T.req = 60; H.T.total = 400; H.T.dom = 20; H.T.gesture = 30; H.T.dbl = 50;

let passed = 0;
const tests = [];
const test = (name, fn) => tests.push([name, fn]);
function reset() {
  answers = {}; timed = {}; pageAnswer = null; playerInfo = null; delayMs = 0; clip = null; opened.length = 0;
  fetchedUrls = []; activeFetches = 0; maxActiveFetches = 0;
  domQuery = () => null; domQueryAll = () => [];
  win.location.pathname = '/watch'; win.location.search = '?v=AAAAAAAAAAA';
  H.clearAll();
  H.T.req = 60; H.T.total = 400; H.T.dom = 20; H.T.gesture = 30; H.T.dbl = 50; H.T.maxChars = 1500000; H.T.batchConcurrency = 3;
  for (const k of Object.keys(store)) delete store[k];
}
async function code(p) { try { await p; return 'ok'; } catch (e) { return e.code; } }
const fetchT = (signal) => H.fetchTranscript('AAAAAAAAAAA', false, signal);

test('uses the shared YTX.bridge (no private message listener)', () => {
  assert(!/addEventListener\('message'/.test(src), 'summarize.js still has its own postMessage bridge');
});
test('page captions without pot= are skipped without HTTP request -> android client gives the transcript', async () => {
  pageAnswer = { status: 'OK', live: false, captionTracks: [track('en', 'https://www.youtube.com/api/timedtext?v=AAA')], audioTracks: [] };
  const andUrl = YT_TT('v=AAA&c=and');
  answers.android = { status: 'OK', tracks: [track('en', andUrl, 'asr')] };
  timed[andUrl] = XML(['hello', 'world']);
  const r = await fetchT();
  assert.strictEqual(r.via, 'android'); assert.strictEqual(r.text, 'hello world');
  assert.deepStrictEqual(r.trail, ['page:no_pot']);
  assert(!fetchedUrls.includes('https://www.youtube.com/api/timedtext?v=AAA'), 'should not fetch page URL without pot=');
});
test('B5: forged foreign-host or non-https baseUrl is rejected without fetch', async () => {
  const badUrls = [
    'https://evil.example/api/timedtext?v=AAA&pot=1',
    'https://www.youtube.com.evil.example/api/timedtext?v=AAA&pot=1',
    'http://www.youtube.com/api/timedtext?v=AAA&pot=1',
    'javascript:alert(1)//?pot=1',
  ];
  for (const bad of badUrls) {
    reset();
    pageAnswer = { status: 'OK', live: false, captionTracks: [track('en', bad)], audioTracks: [] };
    answers = { android: { status: 'OK', tracks: [track('en', bad)] }, ios: { status: 'OK', tracks: [] }, tv: { status: 'OK', tracks: [] } };
    assert.strictEqual(await code(fetchT()), 'fail', 'should reject ' + bad);
    assert(!fetchedUrls.includes(bad), 'must never fetch forged URL: ' + bad);
  }
});
test('page captions with pot= are fetched directly', async () => {
  const url = 'https://www.youtube.com/api/timedtext?v=AAA&pot=tok123';
  pageAnswer = { status: 'OK', live: false, captionTracks: [track('en', url)], audioTracks: [] };
  timed[url] = XML(['from', 'page']);
  const r = await fetchT();
  assert.strictEqual(r.via, 'page'); assert.strictEqual(r.text, 'from page');
});
test('smoke-transcript.py CLIENT stays in sync with summarize.js CLIENTS[0]', () => {
  const smoke = fs.readFileSync(path.join(__dirname, 'smoke-transcript.py'), 'utf8');
  const m = /CLIENT\s*=\s*(\{[^}]+\})/.exec(smoke);
  assert(m, 'CLIENT not found in smoke-transcript.py');
  const smokeClient = JSON.parse(m[1]);
  const androidClient = H.CLIENTS[0][1];
  assert.deepStrictEqual(smokeClient, androidClient);
  assert(smoke.includes('/' + androidClient.clientVersion + ' '), 'smoke-transcript.py UA version out of sync');
});
test('domCues expands collapsed description before opening transcript panel', async () => {
  let expanded = false, openedPanel = false;
  const expandBtn = { click() { expanded = true; } };
  const transcriptBtn = { click() { openedPanel = true; } };
  const seg = {
    querySelector: (s) => (s.includes('Timestamp') ? { textContent: '0:05' } : { textContent: 'from dom' }),
    closest: () => null,
  };
  domQuery = (sel) => {
    if (sel.includes('transcript-section-renderer')) return expanded ? transcriptBtn : null;
    if (sel.includes('#expand')) return expandBtn;
    return null;
  };
  domQueryAll = (sel) => (sel.includes('transcript-segment') && openedPanel ? [seg] : []);
  const cues = await H.domCues('AAAAAAAAAAA');
  assert(expanded, 'should click #expand');
  assert(openedPanel, 'should click transcript button after expanding');
  assert.deepStrictEqual(cues, [{ t: 5, s: 'from dom' }]);
});
test('no captions anywhere, TV asks for sign-in (bot check) -> "none", not "login"', async () => {
  pageAnswer = { status: 'OK', live: false, captionTracks: [], audioTracks: [] };
  answers.tv = { status: 'LOGIN_REQUIRED', tracks: [] };
  assert.strictEqual(await code(fetchT()), 'none');
});
test('live stream, iOS says UNPLAYABLE -> "live"', async () => {
  pageAnswer = { status: 'OK', live: true, captionTracks: [], audioTracks: [] };
  answers.android = { status: 'OK', tracks: [], live: true };
  answers.ios = { status: 'UNPLAYABLE', tracks: [], live: true };
  assert.strictEqual(await code(fetchT()), 'live');
});
test('ended stream without captions -> "none" (isLiveContent alone is not live)', async () => {
  pageAnswer = { status: 'OK', live: false, captionTracks: [], audioTracks: [] };
  answers.android = { status: 'OK', tracks: [], ended: true };
  assert.strictEqual(await code(fetchT()), 'none');
});
test('age-restricted: every source LOGIN_REQUIRED -> "login"', async () => {
  pageAnswer = { status: 'LOGIN_REQUIRED', live: false, captionTracks: [], audioTracks: [] };
  answers = { android: { status: 'LOGIN_REQUIRED', tracks: [] }, ios: { status: 'LOGIN_REQUIRED', tracks: [] }, tv: { status: 'LOGIN_REQUIRED', tracks: [] } };
  assert.strictEqual(await code(fetchT()), 'login');
});
test('page captions empty and clients refused (HTTP 403) -> "http", not "empty"', async () => {
  pageAnswer = { status: 'OK', live: false, captionTracks: [track('en', YT_TT('v=AAA&c=page'))], audioTracks: [] };
  answers = { android: 'http403', ios: 'http403', tv: 'http403' };
  assert.strictEqual(await code(fetchT()), 'http');
});
test('a client lists captions but they come back empty -> "empty"', async () => {
  answers.android = { status: 'OK', tracks: [track('en', YT_TT('v=AAA&c=empty'))] };
  assert.strictEqual(await code(fetchT()), 'empty');
});
test('no network -> "network"', async () => {
  answers = { android: 'neterr', ios: 'neterr', tv: 'neterr' };
  assert.strictEqual(await code(fetchT()), 'network');
});
test('requests that never answer time out -> "timeout"', async () => {
  answers = { android: 'hang', ios: 'hang', tv: 'hang' };
  const t0 = Date.now();
  assert.strictEqual(await code(fetchT()), 'timeout');
  assert(Date.now() - t0 < 1000, 'took ' + (Date.now() - t0) + ' ms');
});
test('copy mode: success puts prompt + transcript on the clipboard, title from the player', async () => {
  const u = YT_TT('v=AAA&c=copy');
  answers.android = { status: 'OK', tracks: [track('en', u)] }; timed[u] = XML(['one', 'two']);
  playerInfo = { id: 'AAAAAAAAAAA', title: 'Real title', author: 'Chan' };
  await H.run('AAAAAAAAAAA', H.watchInfo('AAAAAAAAAAA'), null, 'copy');
  assert(clip && clip.includes('Video: Real title — Chan') && clip.endsWith('--- TRANSCRIPT ---\none two'), clip);
  assert.strictEqual(toastText(), 'Prompt and transcript copied.');
  assert.strictEqual(store.ytxGeminiHistory[0].via, 'android');
});
test('watch page right after navigation: player still on the old video -> no stale title', async () => {
  playerInfo = { id: 'BBBBBBBBBBB', title: 'Old video' };
  const info = await H.watchInfo('AAAAAAAAAAA');
  assert.strictEqual(info.title, '');
});
test('whole fetch over the time limit -> translated timeout message with a retry button', async () => {
  YTX.s.ui_lang = 'tr';
  answers = { android: 'hang', ios: 'hang', tv: 'hang' };
  H.T.req = 5000; // only the overall limit (400 ms) stops it
  await H.run('AAAAAAAAAAA', { id: 'AAAAAAAAAAA', title: 't' }, null, 'copy');
  H.T.req = 60;
  assert(/YouTube zamanında yanıt vermedi/.test(toastText()), toastText());
  assert.strictEqual(toastButton().textContent, 'Tekrar dene');
  assert.strictEqual(store.ytxGeminiLast.code, 'timeout');
  YTX.s.ui_lang = 'en';
});
test('double click (second click right away) does not cancel the fetch', async () => {
  const u = YT_TT('v=AAA&c=dbl');
  answers.android = { status: 'OK', tracks: [track('en', u)] }; timed[u] = XML(['one']); delayMs = 40;
  const p = H.run('AAAAAAAAAAA', { id: 'AAAAAAAAAAA', title: 't' }, null, 'copy');
  await new Promise((r) => setTimeout(r, 10));
  await H.run('AAAAAAAAAAA', { id: 'AAAAAAAAAAA', title: 't' }, null, 'copy');
  await p;
  assert.strictEqual(toastText(), 'Prompt and transcript copied.');
  assert.strictEqual(store.ytxGeminiHistory[0].state, 'ok');
});
test('second click while busy cancels; no failure is recorded', async () => {
  answers = { android: 'hang', ios: 'hang', tv: 'hang' };
  H.T.req = 5000; H.T.total = 5000;
  const p = H.run('AAAAAAAAAAA', { id: 'AAAAAAAAAAA', title: 't' }, null, 'copy');
  await new Promise((r) => setTimeout(r, 80));
  await H.run('AAAAAAAAAAA', { id: 'AAAAAAAAAAA', title: 't' }, null, 'copy');
  await p;
  H.T.req = 60; H.T.total = 400;
  assert(/^Cancelled\./.test(toastText()), toastText());
  assert.strictEqual(store.ytxGeminiLast, undefined);
  assert.strictEqual(store.ytxGeminiHistory[0].state, 'cancelled');
});
test('Gemini mode, quick: tab opened once, record ready with the attached-file prompt', async () => {
  const u = YT_TT('v=AAA&c=gem');
  answers.android = { status: 'OK', tracks: [track('en', u)] }; timed[u] = XML(['alpha']);
  await H.run('AAAAAAAAAAA', { id: 'AAAAAAAAAAA', title: 'T' }, null, 'gemini');
  assert.strictEqual(opened.length, 1); assert(/^https:\/\/gemini\.google\.com\/app#ytx=\w+$/.test(opened[0]), opened[0]);
  const rec = store['ytxGemini:' + opened[0].split('=')[1]];
  assert.strictEqual(rec.state, 'ready'); assert.strictEqual(rec.transcript, 'alpha'); assert(rec.prompt.startsWith('The attached text file is'));
  assert.strictEqual(toastText(), 'Opened in Gemini. | Copy instead');
  toastButton().listeners.click(); await new Promise((r) => setTimeout(r, 10));
  assert(clip && clip.endsWith('alpha'));
});
test('Gemini mode, slow failure: the opened tab gets an error record (not "loading" forever)', async () => {
  answers = { android: 'http403', ios: 'http403', tv: 'http403' }; delayMs = 50;
  await H.run('AAAAAAAAAAA', { id: 'AAAAAAAAAAA', title: 'T' }, null, 'gemini');
  assert.strictEqual(opened.length, 1);
  const rec = store['ytxGemini:' + opened[0].split('=')[1]];
  assert.strictEqual(rec.state, 'error'); assert.strictEqual(rec.code, 'http');
  assert(/refused/.test(rec.message), rec.message);
});
test('Gemini mode, quick failure: no Gemini tab is opened', async () => {
  pageAnswer = { status: 'OK', live: false, captionTracks: [], audioTracks: [] };
  await H.run('AAAAAAAAAAA', { id: 'AAAAAAAAAAA', title: 'T' }, null, 'gemini');
  assert.strictEqual(opened.length, 0);
  assert.strictEqual(toastText(), 'This video has no transcript.');
  assert(!toastButton(), 'no retry for "no transcript"');
});
test('batch mode: bar shows clickable Cancel while busy and cancellation sends error to Gemini', async () => {
  answers = { android: 'hang', ios: 'hang', tv: 'hang' };
  H.T.req = 5000; H.T.total = 5000;
  H.toggleSelect('AAAAAAAAAAA', { id: 'AAAAAAAAAAA', title: 'V1' });
  H.toggleSelect('BBBBBBBBBBB', { id: 'BBBBBBBBBBB', title: 'V2' });
  const p = H.runBatch();
  await new Promise((r) => setTimeout(r, 20));
  const bar = H.getBar();
  assert(bar && bar.classList.contains('ytx-busy'), 'bar should be busy');
  const [, go, cancelBtn] = bar.children;
  assert.strictEqual(go.disabled, true, 'start button should be disabled');
  assert.strictEqual(cancelBtn.disabled, false, 'cancel button must remain enabled');
  assert.strictEqual(cancelBtn.textContent, 'Cancel');
  cancelBtn.click();
  await p;
  const tok = opened[0].split('=')[1];
  assert.strictEqual(store['ytxGemini:' + tok].state, 'error');
  assert.strictEqual(store['ytxGemini:' + tok].code, 'cancelled');
  assert.strictEqual(store.ytxGeminiLast, undefined, 'cancellation should not record failure');
  assert(/^Cancelled\./.test(toastText()), toastText());
  assert.strictEqual(H.getBar().classList.contains('ytx-busy'), false);
});
test('batch mode: clearAll cancels active batch', async () => {
  answers = { android: 'hang', ios: 'hang', tv: 'hang' };
  H.T.req = 5000; H.T.total = 5000;
  H.toggleSelect('AAAAAAAAAAA', { id: 'AAAAAAAAAAA', title: 'V1' });
  const p = H.runBatch();
  await new Promise((r) => setTimeout(r, 20));
  H.clearAll();
  assert.strictEqual(H.getBar(), null, 'clearAll should remove bar immediately');
  await p;
  const tok = opened[0].split('=')[1];
  assert.strictEqual(store['ytxGemini:' + tok].code, 'cancelled');
});
test('batch mode: on timeout the transcripts already fetched are still sent', async () => {
  const u = YT_TT('v=ready');
  answers = { AAAAAAAAAAA: { android: { status: 'OK', tracks: [track('en', u)] } }, android: 'hang', ios: 'hang', tv: 'hang' };
  timed[u] = XML(['ready', 'words']);
  H.T.req = 5000; H.T.total = 150;
  H.toggleSelect('AAAAAAAAAAA', { id: 'AAAAAAAAAAA', title: 'V1' });
  H.toggleSelect('BBBBBBBBBBB', { id: 'BBBBBBBBBBB', title: 'V2' });
  await H.runBatch();
  const rec = store['ytxGemini:' + opened[0].split('=')[1]];
  assert.strictEqual(rec.state, 'ready');
  assert(rec.transcript.includes('ready words'), rec.transcript);
  assert(!rec.transcript.includes('VIDEO 2'), rec.transcript);
});
test('batch mode: timeout with nothing fetched reports an error', async () => {
  answers = { android: 'hang', ios: 'hang', tv: 'hang' };
  H.T.req = 5000; H.T.total = 100;
  H.toggleSelect('AAAAAAAAAAA', { id: 'AAAAAAAAAAA', title: 'V1' });
  await H.runBatch();
  const rec = store['ytxGemini:' + opened[0].split('=')[1]];
  assert.strictEqual(rec.state, 'error');
  assert.strictEqual(rec.code, 'timeout');
});
test('batch mode: concurrency is capped at 3 and combined transcript is capped at maxChars', async () => {
  delayMs = 25;
  H.T.maxChars = 220;
  const ids = ['V1111111111', 'V2222222222', 'V3333333333', 'V4444444444', 'V5555555555', 'V6666666666'];
  for (const id of ids) {
    const u = YT_TT('v=' + id);
    answers[id] = { android: { status: 'OK', tracks: [track('en', u)] } };
    timed[u] = XML(['word'.repeat(30)]);
    H.toggleSelect(id, { id, title: id });
  }
  await H.runBatch();
  assert(maxActiveFetches <= 3, 'expected max concurrency <= 3, got ' + maxActiveFetches);
  const tok = opened[0].split('=')[1];
  const rec = store['ytxGemini:' + tok];
  assert.strictEqual(rec.state, 'ready');
  assert.strictEqual(rec.kind, 'batch');
  assert(rec.transcript.length <= 220, 'transcript exceeded maxChars: ' + rec.transcript.length);
  assert(rec.transcript.includes('=== VIDEO 1 ==='), 'missing video 1 header');
});

test('O2: lazy tile buttons are 0 on start/scan, created once on pointerover/focusin, support Shift+click and recycle', async () => {
  function makeTile(href, title) {
    const attrs = {};
    let linkHref = href;
    const tile = el('ytd-rich-item-renderer');
    const link = {
      getAttribute: (k) => (k === 'href' ? linkHref : null),
      closest: (sel) => (sel.includes('ytd-rich-item-renderer') ? tile : null),
    };
    tile.setHref = (h) => { linkHref = h; };
    tile.setAttribute = (k, v) => { attrs[k] = String(v); };
    tile.getAttribute = (k) => (k in attrs ? attrs[k] : null);
    tile.removeAttribute = (k) => { delete attrs[k]; };
    tile.matches = (sel) => sel.split(',').some((s) => s.trim() === 'ytd-rich-item-renderer');
    tile.closest = (sel) => (sel.split(',').some((s) => s.trim() === 'ytd-rich-item-renderer') ? tile : null);
    tile.contains = (node) => node === tile || node === link || tile.children.includes(node);
    tile.querySelector = (sel) => {
      if (sel.includes('a[href*="/watch?v="]')) return link;
      if (sel.includes('.ytx-gem-btn')) return tile.children.find((c) => c.className && c.className.includes('ytx-gem-btn')) || null;
      if (sel.includes('#video-title')) return { getAttribute: () => title, textContent: title };
      return null;
    };
    tile.querySelectorAll = (sel) => {
      if (sel.includes('.ytx-gem-btn')) return tile.children.filter((c) => c.className && c.className.includes('ytx-gem-btn'));
      return [];
    };
    tile.append = (...nodes) => {
      nodes.forEach((n) => {
        n.remove = () => { const i = tile.children.indexOf(n); if (i >= 0) tile.children.splice(i, 1); };
        tile.children.push(n);
      });
    };
    return { tile, link };
  }

  const t1 = makeTile('/watch?v=11111111111', 'First');
  const t2 = makeTile('/watch?v=22222222222', 'Second');
  domQueryAll = (sel) => {
    if (sel.includes('data-ytx-gem')) return [t1.tile, t2.tile].filter((t) => t.getAttribute('data-ytx-gem'));
    return [];
  };

  mod.start();
  assert.strictEqual(t1.tile.children.length, 0, 'tile 1 should have 0 buttons on load');
  assert.strictEqual(t2.tile.children.length, 0, 'tile 2 should have 0 buttons on load');
  assert(docListeners.pointerover && docListeners.pointerover.length === 1, 'pointerover listener registered');
  assert(docListeners.focusin && docListeners.focusin.length === 1, 'focusin listener registered');

  // Hover tile 1 -> creates 2 buttons once
  docListeners.pointerover[0]({ target: t1.link, relatedTarget: null });
  assert.strictEqual(t1.tile.children.length, 2, 'tile 1 should have Gemini + copy buttons after pointerover');
  assert.strictEqual(t1.tile.getAttribute('data-ytx-gem'), '11111111111');
  const [gemBtn, copyBtn] = t1.tile.children;
  // Moving inside same tile does not recreate buttons
  docListeners.pointerover[0]({ target: t1.link, relatedTarget: t1.tile });
  assert.strictEqual(t1.tile.children[0], gemBtn, 'same button instance reused');

  // Shift+click selects for batch mode
  gemBtn.listeners.click({ shiftKey: true, preventDefault() {}, stopPropagation() {} });
  assert(t1.tile.classList.contains('ytx-gem-sel'), 'Shift+click should select tile');
  assert(H.getBar(), 'batch bar should appear');

  // Copy button works
  const u1 = YT_TT('v=11111111111');
  answers['11111111111'] = { android: { status: 'OK', tracks: [track('en', u1)] } };
  timed[u1] = XML(['copied', 'text']);
  copyBtn.listeners.click({ preventDefault() {}, stopPropagation() {} });
  await new Promise((r) => setTimeout(r, 20));
  assert(clip && clip.includes('copied text'), 'copy button should copy transcript');

  // Keyboard focusin on tile 2 creates buttons
  docListeners.focusin[0]({ target: t2.link, relatedTarget: null });
  assert.strictEqual(t2.tile.children.length, 2, 'tile 2 should have buttons after focusin');
  assert.strictEqual(t2.tile.getAttribute('data-ytx-gem'), '22222222222');

  // Recycled tile with new video id replaces stale buttons on next hover
  t2.tile.setHref('/watch?v=33333333333');
  docListeners.pointerover[0]({ target: t2.link, relatedTarget: null });
  assert.strictEqual(t2.tile.children.length, 2);
  assert.strictEqual(t2.tile.getAttribute('data-ytx-gem'), '33333333333');

  mod.stop();
  assert.strictEqual(docListeners.pointerover.length, 0, 'pointerover listener removed on stop');
  assert.strictEqual(docListeners.focusin.length, 0, 'focusin listener removed on stop');
});

test('B5: core.js YTX.bridge uses a random per-session nonce and rejects forged ids', async () => {
  const vm = require('vm');
  function bootBridge() {
    const listeners = [];
    const posted = [];
    let vmWin = null;
    const ctx = {
      console, setTimeout, clearTimeout,
      crypto: require('crypto').webcrypto,
      location: { pathname: '/' },
      addEventListener(n, fn) { if (n === 'message') listeners.push(fn); },
      removeEventListener() {},
      postMessage(data) {
        posted.push(data);
        listeners.forEach((fn) => fn({ source: vmWin, data }));
      },
      MutationObserver: class { observe() {} disconnect() {} },
      document: { body: null, documentElement: { classList: { toggle() {} } }, addEventListener() {}, getElementById: () => ({ getVideoData: () => ({ video_id: 'V1', title: 'T', author: 'A' }), getVolume: () => 50, isMuted: () => false }) },
      chrome: { storage: { local: { get: async () => ({}), set: async () => {} }, onChanged: { addListener() {} } } },
    };
    vm.createContext(ctx);
    vmWin = vm.runInContext('this.window = this; this', ctx);
    for (const f of ['shared/schema.js', 'content/core.js', 'content/main-world.js']) {
      vm.runInContext(fs.readFileSync(path.join(EXT, f), 'utf8'), ctx, { filename: f });
    }
    return { ctx, posted, listeners, vmWin };
  }
  const a = bootBridge();
  const b = bootBridge();
  // Forged reply with predictable id 'c1' or wrong nonce is ignored before real reply arrives
  a.listeners.forEach((fn) => fn({ source: a.vmWin, data: { ytxr: 1, id: 'c1', result: { id: 'FORGED' } } }));
  const resA = await a.ctx.YTX.bridge('getInfo');
  const resB = await b.ctx.YTX.bridge('getInfo');
  assert.strictEqual(resA.id, 'V1');
  assert.strictEqual(resB.id, 'V1');
  const reqA = a.posted.find((m) => m.ytx === 1);
  const reqB = b.posted.find((m) => m.ytx === 1);
  assert(/^[0-9a-f]{24}:1$/.test(reqA.id), 'expected random hex nonce in bridge id, got ' + reqA.id);
  assert.notStrictEqual(reqA.id, reqB.id, 'session nonces must differ');
});

(async () => {
  for (const [name, fn] of tests) {
    reset();
    try { await fn(); passed++; } catch (e) { console.error('FAIL', name, '\n ', e.message); process.exitCode = 1; }
  }
  console.log(passed + '/' + tests.length + ' tests passed');
  process.exit(process.exitCode || 0);
})();
