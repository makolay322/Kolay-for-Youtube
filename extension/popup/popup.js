/* Popup: settings marked quick:true in the schema + the playlist cleaner button. */
(async function () {
  'use strict';
  const YTX = window.YTX, h = YTX.h, { t, tr } = YTX;
  const list = document.getElementById('list');
  let s;
  try { s = await YTX.loadSettings(); } catch (e) {
    await YTX.loadLang('auto'); YTX.applyStatic();
    list.textContent = ''; list.removeAttribute('aria-busy');
    list.append(h('div', { class: 'ui-empty ui-empty--error', role: 'alert' }, h('p', { class: 'ui-empty__title' }, t('ui.loadFail', 'Could not load the settings.'))));
    document.getElementById('opts').addEventListener('click', () => { chrome.runtime.openOptionsPage(); window.close(); });
    return;
  }
  await YTX.loadLang(s.ui_lang);
  YTX.applyStatic();

  // Written at once (the popup can close at any moment); changes made during a write go out in the next one.
  let patch = {}, saving = false;
  async function save() {
    if (saving) return;
    saving = true;
    try {
      while (Object.keys(patch).length) { const p = patch; patch = {}; await YTX.saveSettings(p); }
    } finally { saving = false; }
    update();
  }
  const ctx = {
    get: (k) => s[k],
    set(k, v) {
      s[k] = v; patch[k] = v;
      save();
      update();
    },
    run() {},
  };

  const rows = [];
  function update() {
    rows.forEach(({ item, el }) => YTX.setDisabled(el, !YTX.depOk(item, s)));
    document.body.classList.toggle('off', !s.enabled);
    offNote.hidden = !!s.enabled;
  }
  const offNote = h('p', { class: 'off-note', hidden: true, role: 'status' }, t('ui.offNote', 'The extension is off — no feature runs.'));

  function render() {
    list.textContent = ''; list.removeAttribute('aria-busy');
    // Master switch
    const master = YTX.ITEMS.enabled;
    list.append(row(master, true), offNote);
    for (const sec of YTX.SCHEMA) {
      const items = sec.items.filter((i) => i.quick && i.key !== 'enabled');
      if (!items.length) continue;
      list.append(h('h3', null, tr.secTitle(sec)));
      items.forEach((it) => list.append(row(it)));
    }
  }
  function row(it, strong) {
    const el = h('div', { class: 'row' + (strong ? ' master' : '') + (it.type === 'select' ? ' sel' : '') }, h('label', { class: 'label' + (strong ? ' strong' : ''), for: 'f_' + it.key }, tr.label(it)), h('div', { class: 'ctl' }, YTX.control(it, ctx)));
    rows.push({ item: it, el });
    return el;
  }

  // --- Playlist cleaning (message to the page's content script) ---
  const plBox = document.getElementById('pl');
  let plTimer = null;
  async function send(cmd, extra) {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab) return null;
    try { return await chrome.tabs.sendMessage(tab.id, Object.assign({ ytx: 'pl', cmd }, extra)); } catch (e) { return null; }
  }
  async function renderPlaylist() {
    const st = await send('status');
    plBox.textContent = '';
    if (!st || !st.onPlaylist) { plBox.hidden = true; clearTimeout(plTimer); return; }
    plBox.hidden = false;
    const info = h('div', { class: 'pl-info' }, st.running
      ? t('ui.plRunning', 'Running… Removed: {r} · Failed: {f}', { r: st.removed, f: st.failed })
      : st.removed || st.failed
        ? t('ui.plDone', 'Removed: {r} · Failed: {f}', { r: st.removed, f: st.failed }) + (st.lastReason ? '\n' + t('ui.plLastError', 'Last error:') + ' ' + st.lastReason : '')
        : t('ui.plReady', 'Ready · loaded videos: {n}', { n: st.items }));
    const btn = h('button', { type: 'button', class: 'ui-btn' + (st.running ? '' : ' ui-btn--primary'), onclick: async () => {
      if (st.running) { await send('stop'); }
      else {
        if (s.p_confirm) {
          clearTimeout(plTimer); document.body.classList.add('dlg');
          const ok = await UI.confirm({ title: t('ui.confirmTitle', 'Are you sure?'), text: t('ui.plConfirm', 'Videos in this list will be removed one by one (currently loaded: {n}). Continue?', { n: st.items }), danger: true, ok: t('ui.plClear', 'Clear list'), cancel: t('ui.cancel', 'Cancel') });
          document.body.classList.remove('dlg');
          if (!ok) { renderPlaylist(); return; }
        }
        await send('start');
      }
      renderPlaylist();
    } }, st.running ? t('ui.plStop', 'Stop') : t('ui.plClear', 'Clear list'));
    plBox.append(h('h3', null, t('ui.plTitle', 'This playlist')), info, btn);
    clearTimeout(plTimer);
    if (st.running) plTimer = setTimeout(renderPlaylist, 1000);
  }

  render(); update(); renderPlaylist();
  document.getElementById('ver').textContent = 'v' + chrome.runtime.getManifest().version;
  document.getElementById('opts').addEventListener('click', () => { chrome.runtime.openOptionsPage(); window.close(); });
})();
