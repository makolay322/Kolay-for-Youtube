/* Unit tests for Wave 2 optimizations:
 *  - O2: shared YTX.tiles() caching per mutation cycle + clutter.js hasJsFilters early return
 *  - O4: dynamic locale loading (loadLang) + no static locale script tags in popup/options HTML
 *  - O5: CSS :is()/:has() grouping in content/style.css
 *  - O6: popup.html does not load options.css
 *   node tools/test-perf.js   -> exit 1 on failure */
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

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

// --- O2: shared tile scan cache & clutter hasJsFilters ---
test('O2: YTX.tiles() caches one DOM scan across multiple onMutate callbacks and skips playlist panel', async () => {
  let qsaTileCalls = 0;
  const makeTile = (tag, title) => {
    const attrs = {};
    return {
      tag, attrs,
      matches: (sel) => sel.split(',').some((s) => s.trim() === tag),
      closest: (sel) => (sel.split(',').some((s) => s.trim() === tag) ? null : null),
      toggleAttribute(k, on) { if (on) attrs[k] = ''; else delete attrs[k]; },
      hasAttribute: (k) => k in attrs,
      removeAttribute(k) { delete attrs[k]; },
      querySelector(s) {
        if (s.includes('#video-title')) return { textContent: title };
        return null;
      },
      querySelectorAll: () => [],
    };
  };
  const tile1 = makeTile('ytd-rich-item-renderer', 'Normal video');
  const tile2 = makeTile('ytd-rich-item-renderer', 'Clickbait title');
  const makeLink = (href, tile, inPanel) => ({
    getAttribute: (k) => (k === 'href' ? href : null),
    closest(sel) {
      if (inPanel && sel.includes('ytd-playlist-panel')) return {};
      if (tile && sel.includes(tile.tag)) return tile;
      return null;
    },
  });
  const links = [
    makeLink('/watch?v=11111111111', tile1, false),
    makeLink('/watch?v=11111111111&t=5', tile1, false), // duplicate link on same tile
    makeLink('/watch?v=22222222222', tile2, false),
    makeLink('/watch?v=33333333333', null, true), // playlist panel -> excluded
  ];

  let moCb = null;
  const storageListeners = [];
  let currentSettings = {
    enabled: true, x_scanMs: 10,
    c_shorts: true, c_topicShelves: false, c_irrelevant: false, c_mixes: false,
    c_coursePodcast: false, c_inProgress: false, c_live: false, c_liveEnded: false,
    c_upcoming: false, c_membersOnly: false, c_minDuration: 0, c_maxDuration: 0,
    c_keywords: '', c_channels: '', c_shelfTitles: '', c_excludePaths: '',
  };

  const ctx = {
    console, setTimeout, clearTimeout,
    location: { pathname: '/' },
    addEventListener() {},
    removeEventListener() {},
    MutationObserver: class { constructor(cb) { moCb = cb; } observe() {} disconnect() {} },
    document: {
      body: {},
      documentElement: { classList: { toggle() {} } },
      querySelectorAll(sel) {
        if (sel.includes('a[href*="/watch?v="]')) { qsaTileCalls++; return links; }
        return [];
      },
    },
    chrome: {
      storage: {
        local: { get: async () => ({ settings: currentSettings }), set: async () => {} },
        onChanged: { addListener(fn) { storageListeners.push(fn); } },
      },
    },
  };
  ctx.window = ctx; ctx.globalThis = ctx;
  loadInContext(['shared/schema.js', 'content/core.js', 'content/clutter.js'], ctx);
  await new Promise((r) => setTimeout(r, 20));

  // With only CSS-only c_shorts enabled, clutter.js scan() must return early with 0 tile queries
  assert.strictEqual(qsaTileCalls, 0, 'clutter.js should not scan tiles when no JS filter is enabled');

  // Register two more consumers (like repeat.js and summarize.js) and trigger one mutation tick
  let seenCounts = [];
  ctx.YTX.onMutate(() => seenCounts.push(ctx.YTX.tiles().length));
  ctx.YTX.onMutate(() => seenCounts.push(ctx.YTX.tiles().length));
  moCb();
  await new Promise((r) => setTimeout(r, 30));
  assert.deepStrictEqual(seenCounts, [2, 2], 'should deduplicate same-tile links and skip playlist panel');
  assert.strictEqual(qsaTileCalls, 1, 'multiple callbacks in one mutation tick must share 1 DOM query');

  // Enable a JS filter (c_keywords) -> clutter.js now scans and hides matching tile
  qsaTileCalls = 0;
  currentSettings = Object.assign({}, currentSettings, { c_keywords: 'clickbait' });
  storageListeners.forEach((fn) => fn({ settings: { newValue: currentSettings } }, 'local'));
  assert.strictEqual(tile1.hasAttribute('data-ytx-clutter'), false);
  assert.strictEqual(tile2.hasAttribute('data-ytx-clutter'), true);

  // One mutation tick with clutter + 2 other modules still does only 1 DOM query
  qsaTileCalls = 0;
  moCb();
  await new Promise((r) => setTimeout(r, 30));
  assert.strictEqual(qsaTileCalls, 1, 'clutter + 2 other consumers must share 1 DOM query per tick');
});

// --- O4: dynamic locale loading ---
test('O4: i18n.loadLang loads only the requested non-English locale once and avoids races', async () => {
  const popupHtml = fs.readFileSync(path.join(EXT, 'popup/popup.html'), 'utf8');
  const optsHtml = fs.readFileSync(path.join(EXT, 'options/options.html'), 'utf8');
  assert(!/shared\/locales\//.test(popupHtml), 'popup.html should not statically load locale scripts');
  assert(!/shared\/locales\//.test(optsHtml), 'options.html should not statically load locale scripts');

  const injected = [];
  const pendingScripts = [];
  const ctx = {
    console,
    navigator: { language: 'en-US' },
    chrome: { i18n: { getUILanguage: () => 'en-US' } },
    document: {
      documentElement: { lang: 'en', appendChild(s) { this._append(s); } },
      head: {
        appendChild(s) {
          injected.push(s.src);
          pendingScripts.push(s);
        },
      },
      createElement: () => ({ src: '', onload: null, onerror: null }),
    },
  };
  ctx.window = ctx; ctx.globalThis = ctx;
  loadInContext(['shared/schema.js', 'shared/i18n.js'], ctx);

  // English -> 0 script tags
  assert.strictEqual(await ctx.YTX.loadLang('en'), 'en');
  assert.strictEqual(injected.length, 0);

  // Unknown language -> falls back to 'en', 0 script tags
  assert.strictEqual(await ctx.YTX.loadLang('xx'), 'en');
  assert.strictEqual(injected.length, 0);

  // Turkish -> injects tr.js once
  const pTr = ctx.YTX.loadLang('tr');
  assert.deepStrictEqual(injected, ['../shared/locales/tr.js']);
  const trScript = pendingScripts.shift();
  vm.runInContext(fs.readFileSync(path.join(EXT, 'shared/locales/tr.js'), 'utf8'), ctx);
  trScript.onload();
  assert.strictEqual(await pTr, 'tr');
  assert.strictEqual(ctx.YTX.t('ui.saved', 'Saved'), 'Kaydedildi');

  // Cached second call -> no new script tag
  assert.strictEqual(await ctx.YTX.loadLang('tr'), 'tr');
  assert.strictEqual(injected.length, 1);

  // Race: request 'de', then immediately switch to 'en' before 'de' resolves
  const pDe = ctx.YTX.loadLang('de');
  const pEn = ctx.YTX.loadLang('en');
  assert.strictEqual(await pEn, 'en');
  const deScript = pendingScripts.shift();
  vm.runInContext(fs.readFileSync(path.join(EXT, 'shared/locales/de.js'), 'utf8'), ctx);
  deScript.onload();
  await pDe;
  assert.strictEqual(ctx.YTX.getLang(), 'en', 'late locale load must not clobber newer language choice');
});

// --- O5 & O6: CSS grouping and popup.html cleanup ---
test('O5 & O6: style.css groups :has() under :is() and popup.html drops options.css', () => {
  const css = fs.readFileSync(path.join(EXT, 'content/style.css'), 'utf8');
  const shortsHasMatches = css.match(/:has\(a\[href\^="\/shorts\/"\]\)/g) || [];
  assert.strictEqual(shortsHasMatches.length, 1, 'duplicate :has(a[href^="/shorts/"]) rules should be grouped with :is()');
  assert(/html\.ytx-hideShorts\s+:is\(/.test(css), 'hideShorts should use :is() grouping');
  assert(/html\.ytx-hideIrrelevant\s+:is\(/.test(css), 'hideIrrelevant should use :is() grouping');

  const popupHtml = fs.readFileSync(path.join(EXT, 'popup/popup.html'), 'utf8');
  assert(!/options\/options\.css/.test(popupHtml), 'popup.html should not load options/options.css');
});

(async () => {
  let passed = 0;
  for (const [name, fn] of tests) {
    try { await fn(); passed++; console.log('ok', name); }
    catch (e) { console.error('FAIL', name, '\n ', e.message); process.exitCode = 1; }
  }
  console.log(passed + '/' + tests.length + ' tests passed');
  process.exit(process.exitCode || 0);
})();
