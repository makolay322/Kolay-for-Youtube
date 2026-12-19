/* Preferred audio language: when a video offers a dubbed / multi-language audio track in the chosen
 * language, it is selected once per video. A track the user picks afterwards is left alone.
 * Uses only the player API (content/main-world.js); nothing leaves the browser. */
(function (g) {
  'use strict';
  const YTX = g.YTX;
  const base = (x) => String(x || '').toLowerCase().split(/[-_.]/)[0];

  // tracks: [{ id, lang, isDefault, isOriginal }], want: language code or 'original', current: id of the playing track.
  // Returns the id to switch to, or null to leave things as they are.
  function pickTrack(tracks, want, current) {
    want = base(want);
    if (!want || !Array.isArray(tracks) || tracks.length < 2) return null;
    if (want === 'original') {
      const pick = tracks.find((t) => t.isOriginal && t.isDefault) || tracks.find((t) => t.isOriginal) || tracks.find((t) => t.isDefault);
      return !pick || pick.id === current ? null : pick.id;
    }
    const cur = current && tracks.find((t) => t.id === current);
    if (cur && base(cur.lang) === want) return null;
    const hits = tracks.filter((t) => base(t.lang) === want);
    if (!hits.length) return null;
    const pick = hits.find((t) => t.isOriginal) || hits.find((t) => t.isDefault) || hits[0];
    return pick.id === current ? null : pick.id;
  }
  YTX.pickAudioTrack = pickTrack;
  if (!YTX.register || !g.document) return; // unit tests load only pickTrack

  function wantedLang(s) {
    if (s.e_dubLang !== 'ui') return s.e_dubLang;
    let l = s.ui_lang;
    if (!l || l === 'auto') {
      try { l = chrome.i18n.getUILanguage(); } catch (e) { l = navigator.language; }
      l = base(l);
      if (!(YTX.LANGS || []).some(([c]) => c === l)) l = 'en';
    }
    return l;
  }
  const videoId = () => (location.pathname === '/watch' ? new URLSearchParams(location.search).get('v') : null);

  let doneFor = '', token = 0, lastLang = null, lastGesture = 0;
  const onGesture = () => { lastGesture = Date.now(); };

  async function apply() {
    const s = YTX.s, vid = videoId();
    if (!s.e_dubLang || s.e_dubLang === 'off' || !vid || vid === doneFor) return;
    doneFor = vid;
    const my = ++token, want = wantedLang(s);
    // The track list appears some time after the video loads
    for (const wait of [300, 700, 1000, 1500, 2500, 4000]) {
      await YTX.sleep(wait);
      if (my !== token || videoId() !== vid) return;
      const r = await YTX.bridge('getAudioTracks', vid);
      if (!r || r.wait || !r.total) continue;
      if (!r.tracks.length) { YTX.log('dub: audio tracks not readable', r.total); return; }
      const pick = pickTrack(r.tracks, want, r.current);
      YTX.log('dub:', want, r.tracks.map((t) => t.id), 'current', r.current, '->', pick);
      if (!pick) return;
      const since = Date.now();
      if (!(await YTX.bridge('setAudioTrack', pick))) return;
      // YouTube sometimes resets the track right after load: put it back once, unless the user acted
      await YTX.sleep(1500);
      if (my !== token || videoId() !== vid || lastGesture >= since) return;
      const r2 = await YTX.bridge('getAudioTracks', vid);
      if (r2 && r2.current && r2.current !== pick) await YTX.bridge('setAudioTrack', pick);
      return;
    }
    // Tracks never became readable (e.g. a long ad): let the next loadedmetadata of this video try again
    if (my === token && doneFor === vid) doneFor = '';
  }

  function onMeta(e) {
    const v = e.target;
    if (v instanceof HTMLVideoElement && v.classList.contains('html5-main-video')) apply();
  }

  YTX.register({
    id: 'dub',
    start() {
      lastLang = YTX.s.e_dubLang;
      document.addEventListener('loadedmetadata', onMeta, true);
      ['pointerdown', 'keydown'].forEach((n) => document.addEventListener(n, onGesture, true));
      YTX.onNav(apply);
      apply();
    },
    stop() {
      token++; doneFor = '';
      document.removeEventListener('loadedmetadata', onMeta, true);
      ['pointerdown', 'keydown'].forEach((n) => document.removeEventListener(n, onGesture, true));
      YTX.offNav(apply);
    },
    update() {
      // Only a change of this setting re-applies to the current video (not any other setting change)
      if (YTX.s.e_dubLang !== lastLang) { lastLang = YTX.s.e_dubLang; token++; doneFor = ''; apply(); }
    },
  });
})(typeof globalThis !== 'undefined' ? globalThis : window);
