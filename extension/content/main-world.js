/* Runs in the page world (MAIN world): the YouTube player API is only reachable here.
 * The content script sends commands via window.postMessage and receives the reply the same way. */
(function () {
  'use strict';
  // Quality order from high to low; if the chosen one is missing, the first available below it is picked (4K → 2K → 1080p → ...)
  const ORDER = ['highres', 'hd2880', 'hd2160', 'hd1440', 'hd1080', 'hd720', 'large', 'medium', 'small', 'tiny'];
  const PREMIUM = /premium|enhanced|yüksek bit|high bitrate|bitrate/i;
  const player = () => document.getElementById('movie_player');

  // --- Audio tracks (multi-language / dubbed audio) ---
  // The player's track objects are minified, so their id ("de-DE.3", "en.4") is found among their own
  // string fields, helped by the audioTrack list in the player response. Unknown shape -> no tracks.
  const TRACK_ID = /^[a-z]{2,3}(?:[-_][A-Za-z0-9]{2,8})*\.\d+$/;
  const ORIGINAL_NAME = /\b(original|orijinal|originale)\b|оригинал|オリジナル/i;
  function knownTracks(p) {
    const map = new Map();
    try {
      const pr = p.getPlayerResponse && p.getPlayerResponse();
      const fmts = (pr && pr.streamingData && pr.streamingData.adaptiveFormats) || [];
      for (const f of fmts) {
        const a = f && f.audioTrack;
        if (a && typeof a.id === 'string' && !map.has(a.id)) {
          const autoDub = !!a.isAutoDubbed;
          const isOriginal = !autoDub && !!(a.isOriginal || a.original || /\.4$/.test(a.id) || ORIGINAL_NAME.test(a.displayName || ''));
          map.set(a.id, { id: a.id, name: a.displayName || '', isDefault: !!a.audioIsDefault, isOriginal, isAutoDubbed: autoDub });
        }
      }
    } catch (e) { /* no player response */ }
    return map;
  }
  function strings(o, depth, out) {
    if (!o || typeof o !== 'object') return out;
    for (const k of Object.keys(o)) {
      if (out.length > 200) break;
      let v;
      try { v = o[k]; } catch (e) { continue; }
      if (typeof v === 'string') out.push(v);
      else if (depth > 0 && v && typeof v === 'object' && !Array.isArray(v)) strings(v, depth - 1, out);
    }
    return out;
  }
  function trackInfo(t, known) {
    if (!t || typeof t !== 'object') return null;
    let li = null;
    try { if (typeof t.getLanguageInfo === 'function') li = t.getLanguageInfo(); } catch (e) { /* ignore */ }
    const strs = strings(li, 1, []).concat(strings(t, 2, []));
    let id = strs.find((x) => known.has(x)) || strs.find((x) => TRACK_ID.test(x));
    if (!id) for (const k of known.values()) if (k.name && strs.includes(k.name)) { id = k.id; break; }
    if (!id) return null;
    const k = known.get(id) || {};
    const isOriginal = !k.isAutoDubbed && !!(k.isOriginal || (li && li.isOriginal === true) || /\.4$/.test(id) || ORIGINAL_NAME.test(k.name || '') || strs.some((x) => ORIGINAL_NAME.test(x)));
    return { id, lang: id.split('.')[0], name: k.name || '', isDefault: !!(k.isDefault || (li && li.isDefault === true)), isOriginal };
  }

  const commands = {
    // q: requested quality, premium: pick the high-bitrate version if one exists at the same resolution
    setQuality(p, q, premium) {
      if (!p.setPlaybackQualityRange || q === 'auto') return { ok: false };
      const levels = ((p.getAvailableQualityLevels && p.getAvailableQualityLevels()) || []).filter((l) => l !== 'auto');
      const data = (p.getAvailableQualityData && p.getAvailableQualityData()) || [];
      if (!levels.length && !data.length) return { ok: false, wait: true }; // player not ready yet
      const have = (l) => levels.includes(l) || data.some((d) => d.quality === l && d.isPlayable !== false);
      let pick;
      if (q === 'highres') pick = ORDER.find(have) || levels[0];
      else pick = ORDER.slice(Math.max(0, ORDER.indexOf(q))).find(have) || levels[levels.length - 1];
      if (!pick) return { ok: false };
      let formatId;
      if (premium) {
        const prem = data.find((d) => d.quality === pick && d.isPlayable !== false && d.formatId && PREMIUM.test(d.qualityLabel || ''));
        if (prem) formatId = prem.formatId;
      }
      if (formatId) p.setPlaybackQualityRange(pick, pick, formatId);
      else p.setPlaybackQualityRange(pick, pick);
      if (p.setPlaybackQuality) p.setPlaybackQuality(pick);
      return { ok: true, pick, premium: !!formatId };
    },
    setCaptions(p, mode, lang) {
      if (mode === 'never') { if (p.unloadModule) p.unloadModule('captions'); return true; }
      if (p.loadModule) p.loadModule('captions');
      if (lang && p.setOption) {
        const list = (p.getOption && p.getOption('captions', 'tracklist')) || [];
        const hit = list.find((t) => t.languageCode === lang) || list.find((t) => (t.languageCode || '').startsWith(lang));
        if (hit) p.setOption('captions', 'track', hit);
        return !!hit;
      }
      if (p.toggleSubtitlesOn) p.toggleSubtitlesOn();
      return true;
    },
    setVolume(p, v) { if (p.unMute && v > 0) p.unMute(); p.setVolume(Math.max(0, Math.min(100, v))); return true; },
    // Caption tracks of the video the player is showing (the page is signed in, so age-restricted and members-only videos work too)
    getCaptionTracks(p, id) {
      const pr = p.getPlayerResponse && p.getPlayerResponse();
      if (!pr || !pr.videoDetails || (id && pr.videoDetails.videoId !== id)) return null;
      const r = pr.captions && pr.captions.playerCaptionsTracklistRenderer;
      return {
        status: pr.playabilityStatus && pr.playabilityStatus.status,
        live: !!(pr.videoDetails.isLive || pr.videoDetails.isUpcoming), // isLiveContent is also true for ended streams
        captionTracks: (r && r.captionTracks) || [],
        audioTracks: (r && r.audioTracks) || [],
      };
    },
    // Audio tracks of the video the player is showing; { wait: true } while it is still another video
    getAudioTracks(p, vid) {
      if (typeof p.getAvailableAudioTracks !== 'function') return { tracks: [], total: 0 };
      const d = (p.getVideoData && p.getVideoData()) || {};
      if (vid && d.video_id !== vid) return { wait: true };
      if (p.classList && p.classList.contains('ad-showing')) return { wait: true }; // tracks are the ad's
      const known = knownTracks(p);
      const list = p.getAvailableAudioTracks() || [];
      const cur = trackInfo(p.getAudioTrack && p.getAudioTrack(), known);
      return { tracks: list.map((t) => trackInfo(t, known)).filter(Boolean), current: cur ? cur.id : null, total: list.length };
    },
    setAudioTrack(p, id) {
      if (typeof p.setAudioTrack !== 'function' || typeof p.getAvailableAudioTracks !== 'function') return false;
      const known = knownTracks(p);
      const t = (p.getAvailableAudioTracks() || []).find((x) => { const i = trackInfo(x, known); return i && i.id === id; });
      if (!t) return false;
      p.setAudioTrack(t);
      return true;
    },
    getInfo(p) {
      const d = (p.getVideoData && p.getVideoData()) || {};
      return { id: d.video_id, title: d.title, author: d.author, isLive: !!d.isLive, volume: p.getVolume && p.getVolume(), muted: p.isMuted && p.isMuted() };
    },
  };

  window.addEventListener('message', (e) => {
    const m = e.data;
    if (e.source !== window || !m || m.ytx !== 1 || typeof m.cmd !== 'string' || typeof m.id !== 'string' || !m.id) return;
    let result = null, error = null;
    try {
      const p = player();
      if (!p) throw new Error('no player');
      if (Object.prototype.hasOwnProperty.call(commands, m.cmd)) result = commands[m.cmd](p, ...(Array.isArray(m.args) ? m.args : []));
    } catch (err) { error = String(err && err.message || err); }
    window.postMessage({ ytxr: 1, id: m.id, result, error }, '*');
  });
})();
