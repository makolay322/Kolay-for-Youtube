/* Unit test for the "preferred audio language" feature with a fake YouTube player.
 * Loads content/main-world.js and content/dub.js in Node with a minimal window/document.
 *   node tools/test-dub.js   -> exit 1 on failure */
const path = require('path');
const assert = require('assert');
const EXT = path.resolve(__dirname, '..', 'extension');

// --- Minimal page environment ---
const listeners = {};
const win = global;
win.window = win;
win.addEventListener = (n, fn) => (listeners[n] = listeners[n] || []).push(fn);
win.removeEventListener = (n, fn) => { listeners[n] = (listeners[n] || []).filter((f) => f !== fn); };
win.postMessage = (data) => setImmediate(() => (listeners.message || []).forEach((fn) => fn({ data, source: win })));
const docListeners = {};
let playerEl = null;
win.document = {
  getElementById: (id) => (id === 'movie_player' ? playerEl : null),
  addEventListener: (n, fn) => (docListeners[n] = docListeners[n] || []).push(fn),
  removeEventListener: (n, fn) => { docListeners[n] = (docListeners[n] || []).filter((f) => f !== fn); },
};
win.HTMLVideoElement = class {};
win.location = { pathname: '/watch', search: '?v=AAA' };
win.chrome = { i18n: { getUILanguage: () => 'tr-TR' } };

// --- Fake player: minified track objects, ids only in nested fields ---
function makePlayer(videoId, ids, defaultId, opts = {}) {
  const mk = (id) => (opts.unknownShape ? { q: 1 } : { xY: { Zb: id, nm: (opts.names && opts.names[id]) || ('name ' + id) }, flag: true });
  const tracks = ids.map(mk);
  let current = tracks[ids.indexOf(defaultId)];
  return {
    calls: [],
    getVideoData: () => ({ video_id: videoId }),
    getPlayerResponse: () => ({ streamingData: { adaptiveFormats: ids.map((id) => ({ audioTrack: Object.assign({ id, displayName: (opts.names && opts.names[id]) || ('name ' + id), audioIsDefault: id === defaultId }, (opts.meta && opts.meta[id]) || {}) })).concat([{ mimeType: 'video/mp4' }]) } }),
    getAvailableAudioTracks: () => tracks,
    getAudioTrack: () => current,
    setAudioTrack(t) {
      this.calls.push(ids[tracks.indexOf(t)]); current = t;
      if (opts.revertOnce && this.calls.length === 1) { current = tracks[ids.indexOf(defaultId)]; if (opts.gesture) (docListeners.pointerdown || []).forEach((fn) => fn()); }
    },
    userPick(id) { current = tracks[ids.indexOf(id)]; },
    currentId: () => ids[tracks.indexOf(current)],
  };
}

// --- YTX stub (what core.js normally provides) ---
let mod = null;
const navCbs = new Set();
let bseq = 0;
const bwait = new Map();
win.addEventListener('message', (e) => { const m = e.data; if (m && m.ytxr === 1 && bwait.has(m.id)) { bwait.get(m.id)(m.result); bwait.delete(m.id); } });
win.YTX = {
  s: { enabled: true, e_dubLang: 'off', ui_lang: 'auto' },
  LANGS: [['en'], ['tr'], ['de'], ['pt']],
  register: (m) => { mod = m; },
  onNav: (fn) => navCbs.add(fn), offNav: (fn) => navCbs.delete(fn),
  sleep: () => new Promise((r) => setImmediate(r)),
  log: () => {},
  bridge: (cmd, ...args) => new Promise((r) => { const id = 't' + (++bseq); bwait.set(id, r); win.postMessage({ ytx: 1, id, cmd, args }); }),
};

require(path.join(EXT, 'content/main-world.js'));
require(path.join(EXT, 'content/dub.js'));
const pick = win.YTX.pickAudioTrack;
const settle = async () => { for (let i = 0; i < 200; i++) await new Promise((r) => setImmediate(r)); };
const nav = (v) => { win.location.search = '?v=' + v; navCbs.forEach((fn) => fn()); };
const bridge = win.YTX.bridge;

let n = 0;
async function test(name, fn) { await fn(); n++; console.log('ok', name); }

(async () => {
  // pickTrack
  await test('pick: wanted dub exists', () => assert.strictEqual(pick([{ id: 'en.4', lang: 'en', isDefault: true }, { id: 'tr.3', lang: 'tr' }], 'tr', 'en.4'), 'tr.3'));
  await test('pick: wanted dub missing -> keep original', () => assert.strictEqual(pick([{ id: 'en.4', lang: 'en' }, { id: 'de.3', lang: 'de' }], 'tr', 'en.4'), null));
  await test('pick: already playing wanted language', () => assert.strictEqual(pick([{ id: 'en.4', lang: 'en' }, { id: 'tr.3', lang: 'tr' }], 'tr', 'tr.3'), null));
  await test('pick: region variants (pt vs pt-BR)', () => assert.strictEqual(pick([{ id: 'en.4', lang: 'en' }, { id: 'pt-BR.3', lang: 'pt-BR' }], 'pt', 'en.4'), 'pt-BR.3'));
  await test('pick: single track -> nothing', () => assert.strictEqual(pick([{ id: 'en.4', lang: 'en' }], 'en', null), null));
  await test('pick: prefers the original among same language', () => assert.strictEqual(pick([{ id: 'de.10', lang: 'de' }, { id: 'de-DE.4', lang: 'de-DE', isDefault: true }, { id: 'en.3', lang: 'en' }], 'de', 'en.3'), 'de-DE.4'));
  await test('pick: original picks isOriginal even when auto-dub is default/current', () => assert.strictEqual(pick([{ id: 'en.4', lang: 'en', isDefault: false, isOriginal: true }, { id: 'tr.3', lang: 'tr', isDefault: true, isOriginal: false }], 'original', 'tr.3'), 'en.4'));
  await test('pick: original returns null when already on original', () => assert.strictEqual(pick([{ id: 'en.4', lang: 'en', isOriginal: true }, { id: 'tr.3', lang: 'tr', isDefault: true }], 'original', 'en.4'), null));
  await test('pick: original falls back to isDefault when isOriginal is absent', () => assert.strictEqual(pick([{ id: 'en.1', lang: 'en', isDefault: true }, { id: 'tr.1', lang: 'tr', isDefault: false }], 'original', 'tr.1'), 'en.1'));
  await test('pick: original returns null when no track is marked original or default', () => assert.strictEqual(pick([{ id: 'en.1', lang: 'en' }, { id: 'tr.1', lang: 'tr' }], 'original', 'tr.1'), null));
  await test('pick: bad input', () => { assert.strictEqual(pick(null, 'tr', null), null); assert.strictEqual(pick([{ id: 'a.1', lang: 'a' }, { id: 'b.1', lang: 'b' }], '', null), null); });

  // main-world commands
  playerEl = makePlayer('AAA', ['en.4', 'tr.3', 'de.3'], 'en.4');
  await test('player: lists minified tracks', async () => {
    const r = await bridge('getAudioTracks', 'AAA');
    assert.deepStrictEqual(r.tracks.map((t) => t.id), ['en.4', 'tr.3', 'de.3']);
    assert.strictEqual(r.current, 'en.4');
    assert.strictEqual(r.tracks[0].isDefault, true);
    assert.strictEqual(r.tracks[0].isOriginal, true);
    assert.strictEqual(r.tracks[1].isOriginal, false);
  });
  await test('player: other video still loaded -> wait', async () => assert.deepStrictEqual(await bridge('getAudioTracks', 'ZZZ'), { wait: true }));
  await test('player: setAudioTrack', async () => { assert.strictEqual(await bridge('setAudioTrack', 'de.3'), true); assert.strictEqual(playerEl.currentId(), 'de.3'); assert.strictEqual(await bridge('setAudioTrack', 'xx.1'), false); });
  playerEl = makePlayer('AAA', ['en.1', 'tr.3'], 'tr.3', {
    names: { 'en.1': 'English original', 'tr.3': 'Turkish (auto-dubbed)' },
    meta: { 'tr.3': { isAutoDubbed: true } },
  });
  await test('player: detects original by displayName and excludes auto-dub', async () => {
    const r = await bridge('getAudioTracks', 'AAA');
    assert.strictEqual(r.tracks[0].isOriginal, true);
    assert.strictEqual(r.tracks[1].isOriginal, false);
  });
  await test('player: unknown track shape -> no tracks, no throw', async () => {
    playerEl = makePlayer('AAA', ['en.4', 'tr.3'], 'en.4', { unknownShape: true });
    const r = await bridge('getAudioTracks', 'AAA');
    assert.strictEqual(r.tracks.length, 0); assert.strictEqual(r.total, 2);
  });
  await test('player: no audio-track API -> empty', async () => { playerEl = { getVideoData: () => ({ video_id: 'AAA' }) }; assert.deepStrictEqual(await bridge('getAudioTracks', 'AAA'), { tracks: [], total: 0 }); });

  // Module flow
  win.YTX.s.e_dubLang = 'off';
  playerEl = makePlayer('AAA', ['en.4', 'tr.3'], 'en.4');
  mod.start();
  await settle();
  await test('flow: off -> untouched', () => assert.deepStrictEqual(playerEl.calls, []));

  win.YTX.s.e_dubLang = 'ui'; mod.update(); await settle();
  await test('flow: "interface language" (browser tr) selects tr dub', () => assert.strictEqual(playerEl.currentId(), 'tr.3'));

  playerEl.userPick('en.4'); nav('AAA'); await settle();
  await test('flow: user choice respected on the same video', () => assert.strictEqual(playerEl.currentId(), 'en.4'));

  win.YTX.s.x_other = 1; mod.update(); await settle();
  await test('flow: unrelated setting change does not re-apply', () => assert.strictEqual(playerEl.currentId(), 'en.4'));

  playerEl = makePlayer('BBB', ['en.4', 'tr.3'], 'en.4'); nav('BBB'); await settle();
  await test('flow: next video (SPA) gets the dub again', () => assert.strictEqual(playerEl.currentId(), 'tr.3'));

  playerEl = makePlayer('CCC', ['en.4', 'de.3'], 'en.4'); nav('CCC'); await settle();
  await test('flow: no dub in the language -> original stays', () => { assert.strictEqual(playerEl.currentId(), 'en.4'); assert.deepStrictEqual(playerEl.calls, []); });

  win.YTX.s.e_dubLang = 'de'; mod.update(); await settle();
  await test('flow: changing the setting applies to the current video', () => assert.strictEqual(playerEl.currentId(), 'de.3'));

  playerEl = makePlayer('EEE', ['en.4', 'de.3'], 'en.4', { revertOnce: true }); nav('EEE'); await settle();
  await test('flow: YouTube resets the track once -> put back once', () => { assert.strictEqual(playerEl.currentId(), 'de.3'); assert.deepStrictEqual(playerEl.calls, ['de.3', 'de.3']); });

  playerEl = makePlayer('FFF', ['en.4', 'de.3'], 'en.4', { revertOnce: true, gesture: true }); nav('FFF'); await settle();
  await test('flow: user acted after the switch -> not forced back', () => { assert.strictEqual(playerEl.currentId(), 'en.4'); assert.deepStrictEqual(playerEl.calls, ['de.3']); });

  // A pre-roll ad is playing: the player already reports the new video id but only the ad's single track
  playerEl = makePlayer('GGG', ['en.4', 'de.3'], 'en.4');
  const realTracks = playerEl.getAvailableAudioTracks;
  let adOn = true;
  playerEl.classList = { contains: (c) => adOn && c === 'ad-showing' };
  playerEl.getAvailableAudioTracks = () => (adOn ? [{ q: 1 }] : realTracks());
  nav('GGG'); await settle();
  adOn = false;
  const mainVideo = Object.assign(new win.HTMLVideoElement(), { classList: { contains: (c) => c === 'html5-main-video' } });
  (docListeners.loadedmetadata || []).forEach((fn) => fn({ target: mainVideo })); await settle();
  await test('flow: long pre-roll ad -> dub applied once the video itself loads', () => assert.strictEqual(playerEl.currentId(), 'de.3'));

  win.YTX.s.e_dubLang = 'original';
  playerEl = makePlayer('HHH', ['en.4', 'tr.3'], 'tr.3', {
    names: { 'en.4': 'English original', 'tr.3': 'Türkçe' },
    meta: { 'tr.3': { isAutoDubbed: true } },
  });
  mod.update(); nav('HHH'); await settle();
  await test('flow: e_dubLang=original switches away from auto-dubbed default', () => assert.strictEqual(playerEl.currentId(), 'en.4'));
  playerEl.userPick('tr.3'); nav('HHH'); await settle();
  await test('flow: user pick respected after original switch on same video', () => assert.strictEqual(playerEl.currentId(), 'tr.3'));

  mod.stop();
  playerEl = makePlayer('DDD', ['en.4', 'de.3'], 'en.4'); nav('DDD'); await settle();
  await test('flow: stopped module does nothing', () => assert.deepStrictEqual(playerEl.calls, []));

  console.log(`\n${n} tests passed`);
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
