// UI theme (portal = default, gece = night purple). Saved in chrome.storage.local, applied to popup + settings.
(() => {
  const KEY = 'ytx_ui_theme', THEMES = ['portal', 'gece'];
  const root = document.documentElement;
  const apply = v => { root.dataset.uiTheme = THEMES.includes(v) ? v : 'portal'; };
  const area = chrome.storage.local;
  area.get(KEY).then(r => apply(r[KEY]));
  chrome.storage.onChanged.addListener((ch, a) => { if (a === 'local' && ch[KEY]) apply(ch[KEY].newValue); });
  document.addEventListener('DOMContentLoaded', () => {
    const sel = document.getElementById('theme');
    if (!sel) return;
    sel.addEventListener('change', () => area.set({ [KEY]: sel.value }));
    area.get(KEY).then(r => { sel.value = THEMES.includes(r[KEY]) ? r[KEY] : 'portal'; });
  });
})();
