/* YouTube player settings: volume, quality, captions, automatic behaviors, page layout. */
(function () {
  'use strict';
  const YTX = window.YTX;
  const STATE_KEY = 'ytxState'; // last volume (kept separate from settings)

  let state = { volume: null };
  let started = false;
  let bcast = null;
  const tabId = Math.random().toString(36).slice(2);
  let lastVideoKey = '';
  let qualityToken = 0, captionToken = 0;
  let life = 0; // bumped by stop(): a start() still awaiting storage must not add listeners afterwards

  // ---------- Helpers ----------
  const $ = (sel, root) => (root || document).querySelector(sel);
  const player = () => document.getElementById('movie_player');
  const video = () => $('#movie_player video.html5-main-video') || $('#movie_player video') || $('video');
  const isWatchPage = () => location.pathname === '/watch';
  const onWatch = () => isWatchPage() || location.pathname.startsWith('/shorts');

  const bridge = YTX.bridge;
  const saveState = () => { try { chrome.storage.local.set({ [STATE_KEY]: state }); } catch (e) { /* extension was reloaded */ } };

  // ---------- Ses ----------
  function setVolume(pct) {
    pct = Math.max(0, Math.min(100, Math.round(pct)));
    bridge('setVolume', pct);
    const v = video();
    if (v) { v.volume = pct / 100; if (pct > 0) v.muted = false; }
    if (YTX.s.e_volMode === 'remember') { state.volume = pct; saveState(); }
  }
  const volNow = () => { const v = video(); return v ? Math.round(v.volume * 100) : 0; };

  // ---------- Kalite ----------
  // The player API becomes ready some time after the video loads; retries a few times until then.
  async function applyQuality() {
    const s = YTX.s;
    if (s.e_quality === 'auto') return;
    const token = ++qualityToken;
    let ok = 0;
    for (const wait of [0, 600, 900, 1500, 2500, 4000]) {
      if (wait) await YTX.sleep(wait);
      if (token !== qualityToken || !YTX.isActive('enhancer')) return;
      const r = await bridge('setQuality', s.e_quality, !!s.e_premium);
      if (r && r.ok && ++ok >= 2) return;
    }
  }

  function syncLoop(v) {
    v = v || video();
    if (!v || !isWatchPage()) return;
    if (YTX.s.e_autoLoop) {
      v.loop = true;
      v.dataset.ytxLoop = '1';
    } else if (v.dataset.ytxLoop) {
      delete v.dataset.ytxLoop;
      v.loop = false;
    }
  }

  const blockAutoplay = (s) => !!(s.e_noAutoplay && !(s.e_noAutoplayList && /[?&]list=/.test(location.search)));

  // ---------- Per-video defaults ----------
  function applyDefaults() {
    const v = video(), s = YTX.s;
    if (!v || !onWatch()) return;
    if (s.e_volMode === 'fixed') setVolume(s.e_volume);
    else if (s.e_volMode === 'remember' && state.volume != null) setVolume(state.volume);
    applyQuality();
    if (s.e_captions === 'never') bridge('setCaptions', 'never');
    else if (s.e_captions === 'on') applyCaptions(s.e_captionLang.trim());
    syncLoop(v);
    if (s.e_noAutonext) autoNextOff();
    if (blockAutoplay(s) && !v.dataset.ytxUserPlayed) {
      // Pause as soon as a new video loads; leave it alone if the user steps in (player click / play key)
      const my = life;
      v.dataset.ytxPausePending = '1';
      [50, 500, 1500].forEach((ms) => setTimeout(() => {
        if (my !== life) return;
        if (!v.paused && !v.dataset.ytxUserPlayed && v.dataset.ytxPausePending && blockAutoplay(YTX.s)) v.pause();
      }, ms));
      setTimeout(() => { if (my === life) delete v.dataset.ytxPausePending; }, 5000);
    }
    if (s.e_autoTheater) setTheater(true);
    if (s.e_expandDesc) expandDescription();
    if (s.e_focus) { const p = player(); if (p) p.focus({ preventScroll: true }); }
  }

  // The caption track list fills in shortly after the captions module loads: retry a few times for a language
  async function applyCaptions(lang) {
    const token = ++captionToken;
    for (const wait of [0, 700, 1500, 3000]) {
      if (wait) await YTX.sleep(wait);
      if (token !== captionToken || !YTX.isActive('enhancer')) return;
      if (await bridge('setCaptions', 'on', lang) || !lang) return;
    }
  }

  function autoNextOff() {
    const b = $('.ytp-autonav-toggle-button[aria-checked="true"]');
    if (b) b.click();
  }
  function setTheater(on) {
    const flexy = $('ytd-watch-flexy');
    if (!flexy || flexy.hasAttribute('theater') === on || flexy.hasAttribute('fullscreen')) return;
    const b = $('.ytp-size-button');
    if (b) b.click();
  }
  function expandDescription() {
    const tries = [() => $('tp-yt-paper-button#expand'), () => $('#description-inline-expander #expand'), () => $('ytd-text-inline-expander #expand')];
    setTimeout(() => { for (const t of tries) { const b = t(); if (b && YTX.visible(b)) { b.click(); break; } } }, 1200);
  }

  // ---------- Page variables (column count, accent color) ----------
  function applyVars() {
    const s = YTX.s, root = document.documentElement;
    root.classList.toggle('ytx-gridOn', s.h_cols > 0);
    root.style.setProperty('--ytx-cols', s.h_cols);
    root.classList.toggle('ytx-accentOn', !!s.h_accentOn);
    root.style.setProperty('--ytx-accent', s.h_accent);
  }
  function clearVars() {
    const root = document.documentElement;
    root.classList.remove('ytx-gridOn', 'ytx-accentOn');
    ['--ytx-cols', '--ytx-accent'].forEach((p) => root.style.removeProperty(p));
  }

  // ---------- Klavye (ses) ----------
  function onKey(e) {
    const s = YTX.s;
    if (!s.s_on || !onWatch()) return;
    const t = e.target;
    if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
    const combo = YTX.comboFromEvent(e);
    if (!combo) return;
    if (s.s_volUp && s.s_volUp === combo) { e.preventDefault(); e.stopPropagation(); setVolume(volNow() + s.s_volStep); }
    else if (s.s_volDown && s.s_volDown === combo) { e.preventDefault(); e.stopPropagation(); setVolume(volNow() - s.s_volStep); }
  }

  // ---------- Video events ----------
  function onVideoEvent(e) {
    const v = e.target;
    if (!(v instanceof HTMLVideoElement) || !v.classList.contains('html5-main-video')) return;
    if (e.type === 'loadedmetadata') {
      const key = location.href + '|' + (v.currentSrc || '').slice(-24);
      if (key !== lastVideoKey) { lastVideoKey = key; delete v.dataset.ytxUserPlayed; delete v.dataset.ytxPausePending; applyDefaults(); }
    } else if (e.type === 'play') {
      if (v.dataset.ytxPausePending && !v.dataset.ytxUserPlayed && blockAutoplay(YTX.s)) { v.pause(); return; }
      if (YTX.s.e_pauseOthers && bcast) bcast.postMessage({ t: 'play', id: tabId });
    }
  }
  function onUserGesture(e) {
    if (e.type === 'pointerdown') {
      const p = player();
      if (!p || !e.target || !p.contains(e.target)) return;
    } else if (e.type === 'keydown') {
      const t = e.target;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const key = e.key ? e.key.toLowerCase() : '';
      if (e.code !== 'Space' && key !== ' ' && e.code !== 'KeyK' && key !== 'k') return;
    }
    const v = video();
    if (v) { v.dataset.ytxUserPlayed = '1'; delete v.dataset.ytxPausePending; }
  }
  function onVisibility() {
    const s = YTX.s, v = video();
    if (!v || !s.e_pauseHidden) return;
    if (document.hidden) { if (!v.paused) { v.pause(); v.dataset.ytxAutoPaused = '1'; } }
    else if (s.e_resumeVisible && v.dataset.ytxAutoPaused) { delete v.dataset.ytxAutoPaused; v.play().catch(() => { /* autoplay blocked */ }); }
  }
  function onBroadcast(e) {
    const v = video();
    if (e.data && e.data.t === 'play' && e.data.id !== tabId && YTX.s.e_pauseOthers && v && !v.paused) v.pause();
  }
  const onNav = () => { lastVideoKey = ''; setTimeout(applyDefaults, 600); };

  const VIDEO_EVENTS = ['loadedmetadata', 'play'];

  YTX.register({
    id: 'enhancer',
    async start() {
      const my = ++life;
      const r = await chrome.storage.local.get(STATE_KEY);
      if (my !== life) return;
      state = Object.assign(state, r[STATE_KEY] || {});
      if (!started) {
        started = true;
        try { bcast = new BroadcastChannel('ytx-pause'); bcast.onmessage = onBroadcast; } catch (e) { bcast = null; }
      }
      VIDEO_EVENTS.forEach((n) => document.addEventListener(n, onVideoEvent, true));
      ['pointerdown', 'keydown'].forEach((n) => document.addEventListener(n, onUserGesture, true));
      window.addEventListener('keydown', onKey, true);
      document.addEventListener('visibilitychange', onVisibility);
      YTX.onNav(onNav);
      this.update();
      applyDefaults();
    },
    stop() {
      life++; qualityToken++; captionToken++;
      VIDEO_EVENTS.forEach((n) => document.removeEventListener(n, onVideoEvent, true));
      ['pointerdown', 'keydown'].forEach((n) => document.removeEventListener(n, onUserGesture, true));
      window.removeEventListener('keydown', onKey, true);
      document.removeEventListener('visibilitychange', onVisibility);
      YTX.offNav(onNav);
      clearVars();
      const v = video();
      if (v) {
        delete v.dataset.ytxPausePending;
        if (v.dataset.ytxLoop) { delete v.dataset.ytxLoop; v.loop = false; }
      }
    },
    update() {
      applyVars();
      syncLoop();
    },
  });
})();
