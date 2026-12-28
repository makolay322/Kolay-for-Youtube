/* Unit test for content/repeat.js: concurrent flush() calls must not double-count deltas
 * or drop deltas queued while a flush is in-flight (B7).
 *   node tools/test-repeat.js   -> exit 1 on failure */
const path = require('path');
const assert = require('assert');
const EXT = path.resolve(__dirname, '..', 'extension');

const win = global;
win.window = win;
const store = {};
let getDelayMs = 20;
let getCalls = 0, setCalls = 0;

win.chrome = {
  storage: {
    local: {
      get: async (k) => {
        getCalls++;
        if (getDelayMs) await new Promise((r) => setTimeout(r, getDelayMs));
        const o = {};
        (Array.isArray(k) ? k : [k]).forEach((x) => { if (x in store) o[x] = JSON.parse(JSON.stringify(store[x])); });
        return o;
      },
      set: async (o) => {
        setCalls++;
        Object.assign(store, JSON.parse(JSON.stringify(o)));
      },
    },
    onChanged: { addListener() {}, removeListener() {} },
  },
};
win.document = { querySelectorAll: () => [] };
win.location = { pathname: '/' };
win.addEventListener = () => {};
win.removeEventListener = () => {};
win.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };

let mod = null;
win.YTX = {
  s: { enabled: true, r_home: true, r_watch: true, r_search: true, r_subs: false, r_shorts: false, r_max: 3, r_ageDays: 30, r_maxEntries: 100, r_visibility: 50 },
  __test: {},
  register: (m) => { mod = m; },
  onMutate() {}, offMutate() {}, onNav() {}, offNav() {}, requestScan() {},
};

require(path.join(EXT, 'content/repeat.js'));
const R = win.YTX.__test;

function reset() {
  R.pending.clear();
  for (const k of Object.keys(store)) delete store[k];
  getDelayMs = 20; getCalls = 0; setCalls = 0;
  YTX.s.r_ageDays = 30; YTX.s.r_maxEntries = 100;
}

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

test('concurrent flush() calls do not double-count the same delta', async () => {
  store.repeatCounts = { vidA: { c: 1, t: Date.now() } };
  R.pending.set('vidA', 1);
  // Simulates saveTimer + onNav/pagehide firing concurrently while storage.local.get is pending
  await Promise.all([R.flush(), R.flush(), R.flush()]);
  assert.strictEqual(store.repeatCounts.vidA.c, 2, 'expected count 2, got ' + store.repeatCounts.vidA.c);
  assert.strictEqual(R.pending.size, 0);
  assert.strictEqual(setCalls, 1);
});

test('deltas added mid-flush are serialized into a follow-up write without overwriting', async () => {
  store.repeatCounts = {};
  R.pending.set('vidA', 1);
  const p1 = R.flush();
  await new Promise((r) => setTimeout(r, 5)); // p1 is awaiting storage.local.get
  R.pending.set('vidB', 1);
  R.pending.set('vidA', 1);
  const p2 = R.flush();
  await Promise.all([p1, p2]);
  assert.strictEqual(store.repeatCounts.vidA.c, 2);
  assert.strictEqual(store.repeatCounts.vidB.c, 1);
  assert.strictEqual(R.pending.size, 0);
  assert.strictEqual(setCalls, 2);
});

test('flush() prunes expired entries and enforces r_maxEntries', async () => {
  const now = Date.now();
  YTX.s.r_ageDays = 7;
  YTX.s.r_maxEntries = 2;
  store.repeatCounts = {
    oldVid: { c: 5, t: now - 10 * 86400000 },
    keep1: { c: 1, t: now - 2000 },
    keep2: { c: 1, t: now - 1000 },
  };
  R.pending.set('newest', 1);
  await R.flush();
  assert.strictEqual(store.repeatCounts.oldVid, undefined, 'expired entry should be pruned');
  assert.strictEqual(store.repeatCounts.keep1, undefined, 'oldest entry over maxEntries should be evicted');
  assert.strictEqual(store.repeatCounts.keep2.c, 1);
  assert.strictEqual(store.repeatCounts.newest.c, 1);
});

test('scans do not rewrite a fresh record; an aged one is refreshed once; hiding still works', async () => {
  getDelayMs = 0;
  const tile = () => {
    const attrs = new Set();
    return { dataset: {}, attrs, matches: () => false, closest: () => null, removeAttribute: (a) => attrs.delete(a), toggleAttribute: (a, on) => (on ? attrs.add(a) : attrs.delete(a)) };
  };
  const fresh = tile(), aged = tile();
  YTX.tiles = () => [{ tile: fresh, videoHref: '/watch?v=freshVid' }, { tile: aged, videoHref: '/watch?v=agedVid1' }];
  const now = Date.now();
  store.repeatCounts = { freshVid: { c: 3, t: now - 86400000 }, agedVid1: { c: 3, t: now - 4 * 86400000 } };
  let scan, changed;
  YTX.onMutate = (fn) => { scan = fn; };
  chrome.storage.onChanged.addListener = (fn) => { changed = fn; };
  await mod.start();
  assert(fresh.attrs.has('data-ytx-repeat') && aged.attrs.has('data-ytx-repeat'), 'both tiles should be hidden');
  assert.deepStrictEqual([...R.pending.keys()], ['agedVid1']);
  await R.flush();
  assert.strictEqual(setCalls, 1);
  assert(store.repeatCounts.agedVid1.t >= now);
  assert.strictEqual(store.repeatCounts.agedVid1.c, 3);
  for (let i = 0; i < 3; i++) { changed({ repeatCounts: { newValue: store.repeatCounts } }, 'local'); scan(); }
  assert.strictEqual(R.pending.size, 0, 'no further writes queued');
  await R.flush();
  assert.strictEqual(setCalls, 1);
  assert(fresh.attrs.has('data-ytx-repeat') && aged.attrs.has('data-ytx-repeat'));
  mod.stop();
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
