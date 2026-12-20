/* Core: settings loading, module lifecycle, shared helpers. */
(function () {
  'use strict';
  const YTX = window.YTX;
  YTX.s = Object.assign({}, YTX.DEFAULTS);

  const modules = [];
  YTX.register = (m) => modules.push(m); // { id, start(), stop(), update() }
  // Modules that only have an on/off switch (e.g. m_repeat) check their own key
  YTX.isActive = (id) => !!(YTX.s.enabled && (!(('m_' + id) in YTX.DEFAULTS) || YTX.s['m_' + id]));
  YTX.log = (...a) => { if (YTX.s.x_debug) console.log('[YTX]', ...a); };

  // --- Helpers ---
  YTX.sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  YTX.visible = (el) => !!(el && (el.offsetParent || el.getClientRects().length));
  YTX.lines = (text) => String(text || '').split('\n').map((x) => x.trim()).filter(Boolean);
  YTX.waitFor = async (fn, timeout, token) => {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      if (token && token.cancelled) return null;
      const v = fn();
      if (v) return v;
      await YTX.sleep(100);
    }
    return null;
  };
  // YouTube reacts to some buttons only with a full pointer event sequence
  YTX.realClick = (el) => {
    ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click'].forEach((type) => {
      const Ctor = type.startsWith('pointer') ? PointerEvent : MouseEvent;
      el.dispatchEvent(new Ctor(type, { bubbles: true, cancelable: true, composed: true, view: window, button: 0 }));
    });
  };
  // Bridge to the player API in the page world (content/main-world.js). Resolves to null on timeout.
  let bridgeSeq = 0;
  const bridgeNonce = (typeof crypto !== 'undefined' && crypto.getRandomValues)
    ? Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('')
    : Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2);
  const bridgeWaiting = new Map();
  window.addEventListener('message', (e) => {
    const m = e.data;
    if (e.source !== window || !m || m.ytxr !== 1 || typeof m.id !== 'string' || !m.id.startsWith(bridgeNonce + ':')) return;
    const w = bridgeWaiting.get(m.id);
    if (w) { bridgeWaiting.delete(m.id); w(m.result); }
  });
  YTX.bridge = (cmd, ...args) => new Promise((resolve) => {
    const id = bridgeNonce + ':' + (++bridgeSeq);
    bridgeWaiting.set(id, resolve);
    window.postMessage({ ytx: 1, id, cmd, args }, '*');
    setTimeout(() => { if (bridgeWaiting.delete(id)) resolve(null); }, 1500);
  });
  // Builds a matcher from the lines of a setting (/regex/i or plain text)
  YTX.matchers = (text) => YTX.lines(text).map((l) => {
    const m = l.match(/^\/(.+)\/([a-z]*)$/);
    if (m) { try { const re = new RegExp(m[1], m[2] || 'i'); return (t) => re.test(t); } catch (e) { /* treat as plain text */ } }
    const low = l.toLowerCase();
    return (t) => t.toLowerCase().includes(low);
  });

  // --- Shared tile scan (cached for one mutation/navigation tick so modules scan the DOM once) ---
  const TILE_LINK_SELECTOR = 'a[href*="/watch?v="], a[href^="/shorts/"], a[href*="list="], a[href^="/playlist"]';
  const TILE_INNER_SELECTOR = [
    'ytd-compact-video-renderer', 'ytd-compact-playlist-renderer', 'ytd-compact-radio-renderer', 'yt-lockup-view-model',
    'ytd-video-renderer', 'ytd-grid-video-renderer', 'ytd-radio-renderer', 'ytd-playlist-renderer',
    'ytm-shorts-lockup-view-model', 'ytd-reel-item-renderer',
  ].join(',');
  const TILE_NEVER = 'ytd-playlist-panel-video-renderer, ytd-playlist-panel-renderer';

  let cacheDepth = 0, tileCache = null;
  function collectTiles() {
    const map = new Map();
    document.querySelectorAll(TILE_LINK_SELECTOR).forEach((a) => {
      if (a.closest(TILE_NEVER)) return;
      const tile = a.closest('ytd-rich-item-renderer') || a.closest(TILE_INNER_SELECTOR);
      if (!tile) return;
      let rec = map.get(tile);
      if (!rec) { rec = { tile, videoHref: null }; map.set(tile, rec); }
      if (!rec.videoHref) {
        const href = a.getAttribute('href') || '';
        if (href.includes('/watch?v=') || href.startsWith('/shorts/')) rec.videoHref = href;
      }
    });
    return [...map.values()];
  }
  function withTileCache(fn) {
    cacheDepth++;
    try { fn(); } finally { if (--cacheDepth === 0) tileCache = null; }
  }
  YTX.tiles = () => {
    if (cacheDepth > 0) {
      if (!tileCache) tileCache = collectTiles();
      return tileCache;
    }
    return collectTiles();
  };

  // --- Shared DOM observer (single MutationObserver, throttled) ---
  const mutateCbs = new Set();
  let mo = null, moTimer = null;
  function fireMutate() {
    moTimer = null;
    withTileCache(() => { mutateCbs.forEach((fn) => { try { fn(); } catch (e) { console.error('[YTX]', e); } }); });
  }
  function schedule() { if (!moTimer) moTimer = setTimeout(fireMutate, YTX.s.x_scanMs || 250); }
  YTX.onMutate = (fn) => {
    mutateCbs.add(fn);
    if (!mo && document.body) { mo = new MutationObserver(schedule); mo.observe(document.body, { childList: true, subtree: true }); }
  };
  YTX.offMutate = (fn) => {
    mutateCbs.delete(fn);
    if (!mutateCbs.size && mo) { mo.disconnect(); mo = null; }
  };
  YTX.requestScan = schedule;

  const navCbs = new Set();
  YTX.onNav = (fn) => navCbs.add(fn);
  YTX.offNav = (fn) => navCbs.delete(fn);
  window.addEventListener('yt-navigate-finish', () => {
    withTileCache(() => { navCbs.forEach((fn) => { try { fn(); } catch (e) { console.error('[YTX]', e); } }); });
    schedule();
  });

  // --- Root settings classes (<html class="ytx-...">) ---
  function applyClasses() {
    const root = document.documentElement;
    for (const it of Object.values(YTX.ITEMS)) {
      if (!it.cls) continue;
      const on = !!YTX.s[it.key] && YTX.s.enabled && (!it.module || YTX.isActive(it.module));
      root.classList.toggle('ytx-' + it.cls, on);
    }
  }

  // --- Module lifecycle ---
  const running = new Set();
  function refresh() {
    applyClasses();
    for (const m of modules) {
      const should = YTX.isActive(m.id);
      try {
        if (should && !running.has(m.id)) { running.add(m.id); m.start(); }
        else if (!should && running.has(m.id)) { running.delete(m.id); m.stop(); }
        else if (should && m.update) m.update();
      } catch (e) { console.error('[YTX] module error', m.id, e); }
    }
  }

  async function boot() {
    YTX.s = await YTX.loadSettings();
    refresh();
    chrome.storage.onChanged.addListener((ch, area) => {
      if (area !== 'local' || !ch[YTX.STORE_KEY]) return;
      YTX.s = Object.assign({}, YTX.DEFAULTS, ch[YTX.STORE_KEY].newValue || {});
      refresh();
    });
  }
  if (document.body) boot(); else document.addEventListener('DOMContentLoaded', boot, { once: true });
})();
