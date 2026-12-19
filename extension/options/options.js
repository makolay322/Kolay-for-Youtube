/* Settings page: generated from the schema, changes are saved instantly. */
(function () {
  'use strict';
  const YTX = window.YTX;
  const { t, tr } = YTX;
  const REPEAT_KEY = 'repeatCounts';
  const THEME_KEY = 'ytx_ui_theme', THEMES = ['portal', 'gece'];
  const GEM_LAST = 'ytxGeminiLast', GEM_HEALTH = 'ytxGeminiHealth', GEM_HIST = 'ytxGeminiHistory';
  let settings = Object.assign({}, YTX.DEFAULTS);
  let rows = {}; // key -> { item, el }

  const $ = (sel, root) => (root || document).querySelector(sel);
  const h = YTX.h;
  // Notices use the kit toast (stacks, pauses on hover, announced to screen readers)
  function toast(msg, ms) { UI.toast(msg, ms ? { duration: ms } : {}); }
  // Native confirm() replaced by the kit dialog (focus lands on Cancel)
  const ask = (text, danger) => UI.confirm({ text, danger: danger !== false, title: t('ui.confirmTitle', 'Are you sure?'), ok: t('ui.ok', 'OK'), cancel: t('ui.cancel', 'Cancel') });

  let savedTimer;
  function flashSaved() {
    const el = $('#saved');
    el.classList.add('on');
    clearTimeout(savedTimer); savedTimer = setTimeout(() => el.classList.remove('on'), 1400);
  }

  // Batch changes and write once (sliders fire many events)
  let patch = {}, saveTimer = null;
  function set(key, value) {
    settings[key] = value;
    patch[key] = value;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(async () => { const p = patch; patch = {}; await YTX.saveSettings(p); flashSaved(); }, 150);
    updateDeps();
    if (YTX.ITEMS[key].type === 'shortcut') updateConflicts();
    if (key === 'ui_lang') applyLang();
  }

  const ctx = { get: (k) => settings[k], set, run: (id) => runAction(id) };

  async function runAction(id) {
    if (id === 'repeatStats') {
      const r = (await chrome.storage.local.get(REPEAT_KEY))[REPEAT_KEY] || {};
      const ids = Object.keys(r);
      const hidden = ids.filter((k) => r[k].c >= settings.r_max).length;
      toast(t('ui.statsMsg', 'Tracked videos: {n}\nHidden (≥{max} impressions): {hidden}', { n: ids.length, max: settings.r_max, hidden }));
    } else if (id === 'repeatReset') {
      if (!(await ask(t('ui.confirmCounters', 'Delete all impression counters?')))) return;
      await chrome.storage.local.remove(REPEAT_KEY);
      toast(t('ui.countersReset', 'Counters reset.'));
    } else if (id === 'gemLast') {
      const last = (await chrome.storage.local.get(GEM_LAST))[GEM_LAST];
      if (!last) { toast(t('ui.gemNone', 'No problem recorded.')); return; }
      toast(t('ui.gemLast', '{when} · {side} · {stage}: {msg}', {
        when: new Date(last.ts).toLocaleString(), side: last.side || 'youtube', stage: last.stage || last.code || '', msg: last.message || '',
      }), 12000);
    } else if (id === 'gemCopy') {
      const r = await chrome.storage.local.get([GEM_LAST, GEM_HEALTH, GEM_HIST]);
      const info = { version: chrome.runtime.getManifest().version, browser: navigator.userAgent, last: r[GEM_LAST] || null, geminiPageCheck: r[GEM_HEALTH] || null, recent: (r[GEM_HIST] || []).slice(0, 5) };
      try { await navigator.clipboard.writeText(JSON.stringify(info, null, 2)); toast(t('ui.gemCopied', 'Diagnostics copied.')); }
      catch (e) { toast(t('ui.gemCopyFail', 'Could not copy.')); }
    } else if (id === 'gemClear') {
      if (!(await ask(t('ui.gemConfirmClear', 'Delete the summary history and the stored problem?')))) return;
      await chrome.storage.local.remove([GEM_LAST, GEM_HEALTH, GEM_HIST]);
      renderHistory();
      toast(t('ui.gemCleared', 'History cleared.'));
    }
  }

  // Recent Gemini summaries under the diagnostics section; "Retry" opens the video, fetches the transcript and offers to open Gemini
  async function renderHistory() {
    const box = $('#gemHist');
    if (!box) return;
    const list = (await chrome.storage.local.get(GEM_HIST))[GEM_HIST] || [];
    box.textContent = '';
    box.append(h('div', { class: 'gem-hist-title' }, t('ui.gemHist', 'Recent summaries')));
    if (!list.length) { box.append(h('div', { class: 'desc' }, t('ui.gemHistEmpty', 'Nothing yet.'))); return; }
    for (const it of list) {
      const retry = it.mode === 'batch' ? null : h('a', { href: 'https://www.youtube.com/watch?v=' + encodeURIComponent(it.id) + '#ytx-sum', target: '_blank', rel: 'noopener' }, t('ui.gemRetry', 'Retry'));
      box.append(h('div', { class: 'gem-hist-row' + (it.state === 'error' ? ' bad' : '') },
        h('span', { class: 'gem-hist-mark' }, it.state === 'error' ? '✗' : '✓'),
        h('span', { class: 'gem-hist-name' }, it.title || it.id),
        h('span', { class: 'gem-hist-when' }, new Date(it.ts).toLocaleString() + (it.code ? ' · ' + it.code : '')),
        retry));
    }
  }

  function build() {
    const nav = $('#nav'), main = $('#main');
    nav.textContent = ''; main.textContent = ''; rows = {};
    main.classList.remove('state-wrap'); main.removeAttribute('aria-busy');
    let lastGroup = null;
    YTX.SCHEMA.forEach((sec) => {
      const title = tr.secTitle(sec);
      if (sec.group !== lastGroup) { lastGroup = sec.group; nav.append(h('div', { class: 'nav-group' }, tr.group(sec.group))); }
      const a = h('a', { href: '#sec_' + sec.id, onclick: (e) => { e.preventDefault(); $('#sec_' + sec.id).scrollIntoView({ behavior: reduceMotion() ? 'auto' : 'smooth' }); } }, title);
      a.dataset.sec = sec.id;
      nav.append(a);
      const card = h('section', { id: 'sec_' + sec.id, class: sec.group === 'other' ? 'minor' : '' },
        h('div', { class: 'sec-head' }, h('h2', null, title),
          h('button', { type: 'button', class: 'ui-btn ui-btn--sm ui-btn--ghost sec-reset', onclick: () => resetSection(sec) }, t('ui.resetSection', 'Reset section'))),
        h('p', { class: 'sec-desc' }, tr.secDesc(sec)));
      for (const item of sec.items) {
        const wide = item.type === 'textarea';
        const lab = tr.label(item), dsc = tr.desc(item);
        const label = h('div', null,
          h(item.key ? 'label' : 'div', { class: 'label', for: item.key && item.type !== 'shortcut' ? 'f_' + item.key : null }, lab),
          dsc ? h('div', { class: 'desc' }, dsc) : null,
          item.type === 'shortcut' ? h('div', { class: 'conflict-msg' }) : null);
        const ctl = h('div', { class: 'ctl' }, YTX.control(item, ctx));
        const row = h('div', { class: 'row' + (wide ? ' wide' : '') + (item.type === 'toggle' ? ' tg' : '') }, label, ctl);
        // Search matches the current language and English
        row.dataset.text = [lab, dsc, title, item.label, item.desc, sec.title].join(' ').toLowerCase();
        if (item.key) rows[item.key] = { item, el: row };
        card.append(row);
      }
      if (sec.id === 'geminiDiag') card.append(h('div', { id: 'gemHist', class: 'gem-hist' }));
      main.append(card);
    });
    renderHistory();
    updateDeps();
    updateConflicts();
    observeSections();
    filter();
  }

  function updateDeps() {
    for (const { item, el } of Object.values(rows)) YTX.setDisabled(el, !YTX.depOk(item, settings));
  }

  // Two shortcuts on the same key: mark both
  function updateConflicts() {
    const sc = Object.values(rows).filter(({ item }) => item.type === 'shortcut');
    for (const { item, el } of sc) {
      const v = settings[item.key];
      const other = v && sc.find((o) => o.item.key !== item.key && settings[o.item.key] === v);
      el.classList.toggle('conflict', !!other);
      el.querySelector('.conflict-msg').textContent = other ? t('ui.conflict', 'Also used by “{name}”.', { name: tr.label(other.item) }) : '';
    }
  }

  async function resetSection(sec) {
    if (!(await ask(t('ui.confirmSection', 'Reset the settings in “{title}” to defaults?', { title: tr.secTitle(sec) })))) return;
    const p = {};
    sec.items.forEach((it) => { if (it.key) p[it.key] = it.def; });
    await YTX.saveSettings(p);
    settings = await YTX.loadSettings();
    await applyLang(); toast(t('ui.sectionReset', 'Section reset.'));
  }

  // Search
  const search = $('#search');
  function filter() {
    const q = search.value.trim().toLowerCase();
    document.querySelectorAll('.row').forEach((r) => r.classList.toggle('hidden', !!q && !r.dataset.text.includes(q)));
    let any = false;
    document.querySelectorAll('#main section').forEach((s) => {
      const vis = !q || !!s.querySelector('.row:not(.hidden)');
      s.style.display = vis ? '' : 'none';
      any = any || vis;
    });
    const nr = $('#noresults');
    nr.hidden = any;
    if (!any) $('#noresultsMsg').textContent = t('ui.noResults', 'No settings match “{q}”.', { q: search.value.trim() });
  }
  search.addEventListener('input', filter);
  search.addEventListener('keydown', (e) => { if (e.key === 'Escape') { search.value = ''; filter(); search.blur(); } });
  document.addEventListener('keydown', (e) => {
    if (e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName) && !document.activeElement.classList.contains('keybox')) {
      e.preventDefault(); search.focus();
    }
  });

  // Language picker in the header (same setting as General › Language)
  const langSel = $('#lang');
  langSel.append(...YTX.ITEMS.ui_lang.options.map((o) => h('option', { value: o[0] }, tr.option(YTX.ITEMS.ui_lang, o))));
  langSel.addEventListener('change', () => set('ui_lang', langSel.value));

  let langSeq = 0;
  async function applyLang() {
    const my = ++langSeq;
    await YTX.loadLang(settings.ui_lang);
    if (my !== langSeq) return;
    document.title = 'Kolay for YouTube – ' + t('ui.settings', 'Settings');
    YTX.applyStatic();
    search.setAttribute('aria-label', search.placeholder);
    langSel.setAttribute('aria-label', tr.label(YTX.ITEMS.ui_lang));
    const themeSel = $('#theme');
    if (themeSel) themeSel.setAttribute('aria-label', themeSel.title);
    langSel.value = settings.ui_lang;
    langSel.options[0].textContent = tr.option(YTX.ITEMS.ui_lang, YTX.ITEMS.ui_lang.options[0]);
    build();
  }

  // Export / import / reset
  $('#export').addEventListener('click', async () => {
    const theme = (await chrome.storage.local.get(THEME_KEY))[THEME_KEY];
    const data = Object.assign({}, settings, { [THEME_KEY]: THEMES.includes(theme) ? theme : 'portal' });
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = h('a', { href: url, download: 'kolay-youtube-settings.json' });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
  $('#import').addEventListener('click', () => $('#file').click());
  $('#file').addEventListener('change', async (e) => {
    const f = e.target.files[0]; e.target.value = '';
    if (!f) return;
    try {
      const obj = JSON.parse(await f.text());
      const clean = {};
      for (const k of Object.keys(YTX.DEFAULTS)) if (k in obj && typeof obj[k] === typeof YTX.DEFAULTS[k]) clean[k] = obj[k];
      await YTX.replaceSettings(clean);
      const hasTheme = THEMES.includes(obj[THEME_KEY]);
      if (hasTheme) await chrome.storage.local.set({ [THEME_KEY]: obj[THEME_KEY] });
      settings = await YTX.loadSettings(); await applyLang();
      toast(t('ui.imported', '{n} settings imported.', { n: Object.keys(clean).length + (hasTheme ? 1 : 0) }));
    } catch (err) { toast(t('ui.badFile', 'Invalid settings file.')); }
  });
  $('#reset').addEventListener('click', async () => {
    if (!(await ask(t('ui.confirmAll', 'Reset all settings to defaults?')))) return;
    await YTX.replaceSettings({});
    await chrome.storage.local.remove(THEME_KEY);
    settings = await YTX.loadSettings(); await applyLang(); toast(t('ui.allReset', 'Settings reset.'));
  });

  const reduceMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  // The sticky header wraps to more lines in narrow windows: keep nav and section anchors below it
  const header = $('header');
  new ResizeObserver(() => document.documentElement.style.setProperty('--hdr', header.offsetHeight + 'px')).observe(header);

  // Highlight the active section in the side menu while scrolling
  const obs = new IntersectionObserver((es) => {
    es.forEach((e) => { if (e.isIntersecting) {
      document.querySelectorAll('nav a').forEach((a) => a.classList.toggle('active', a.dataset.sec === e.target.id.slice(4)));
    } });
  }, { rootMargin: '-20% 0px -70% 0px' });
  function observeSections() { obs.disconnect(); document.querySelectorAll('#main section').forEach((s) => obs.observe(s)); }

  // Refresh the page if settings change elsewhere (popup, shortcut)
  chrome.storage.onChanged.addListener((ch, area) => {
    if (area !== 'local' || !ch[YTX.STORE_KEY] || Object.keys(patch).length) return;
    const next = Object.assign({}, YTX.DEFAULTS, ch[YTX.STORE_KEY].newValue || {});
    const changed = Object.keys(next).filter((k) => next[k] !== settings[k]);
    if (!changed.length || document.activeElement && /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) return;
    settings = next; applyLang();
  });

  (async function init() {
    try { settings = await YTX.loadSettings(); } catch (e) {
      await YTX.loadLang('auto'); YTX.applyStatic();
      const main = $('#main'); main.classList.remove('state-wrap'); main.removeAttribute('aria-busy'); main.textContent = '';
      main.append(h('div', { class: 'ui-empty ui-empty--error', role: 'alert' },
        h('p', { class: 'ui-empty__title' }, t('ui.loadFail', 'Could not load the settings.')),
        h('button', { type: 'button', class: 'ui-btn', onclick: () => location.reload() }, t('ui.retry', 'Try again'))));
      return;
    }
    $('#ver').textContent = 'v' + chrome.runtime.getManifest().version;
    await applyLang();
    if (location.hash.startsWith('#sec_')) { const el = document.getElementById(location.hash.slice(1)); if (el) el.scrollIntoView(); }
  })();
})();
