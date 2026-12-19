/* Minimal core for content/speed.js so all-sites frames do not parse the full YouTube schema. */
(function (g) {
  'use strict';
  const YTX = (g.YTX = g.YTX || {});
  const SPEED_DEFAULTS = {
    enabled: true,
    ui_lang: 'auto',
    sp_on: true,
    sp_kPreset: 'G',
    sp_kReset: 'R',
    sp_kSlow: 'O',
    sp_kFast: 'P',
    sp_preset: 1.5,
    sp_step: 0.1,
    sp_remember: true,
    sp_perSite: false,
    sp_pitch: true,
    sp_osd: true,
  };

  function comboFromEvent(e) {
    const k = e.key;
    if (['Control', 'Shift', 'Alt', 'Meta', 'Dead', 'Unidentified'].includes(k)) return '';
    const parts = [];
    if (e.ctrlKey) parts.push('Ctrl');
    if (e.altKey) parts.push('Alt');
    const isLetter = k.length === 1 && k.toLowerCase() !== k.toUpperCase();
    if (e.shiftKey && (k.length > 1 || isLetter || k === ' ')) parts.push('Shift');
    if (e.metaKey) parts.push('Meta');
    parts.push(k === ' ' ? 'Space' : k.length === 1 ? k.toUpperCase() : k);
    return parts.join('+');
  }

  const STORE_KEY = 'settings';
  const api = (g.chrome && g.chrome.storage && g.chrome.storage.local) || null;

  YTX.SPEED_DEFAULTS = SPEED_DEFAULTS;
  if (!YTX.STORE_KEY) YTX.STORE_KEY = STORE_KEY;
  if (!YTX.comboFromEvent) YTX.comboFromEvent = comboFromEvent;
  YTX.loadSpeedSettings = async function () {
    const r = await api.get(STORE_KEY);
    return Object.assign({}, SPEED_DEFAULTS, r[STORE_KEY] || {});
  };
})(typeof globalThis !== 'undefined' ? globalThis : window);
