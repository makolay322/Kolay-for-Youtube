/* Shared control builder for the options page and popup. */
(function (g) {
  'use strict';
  const YTX = g.YTX;

  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (k === 'class') el.className = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (v !== undefined && v !== null && v !== false) el.setAttribute(k, v === true ? '' : v);
    }
    kids.flat().forEach((c) => c != null && el.append(c));
    return el;
  }

  // ctx: { get(key), set(key, value), run(actionId) }
  function control(item, ctx) {
    const v = item.key ? ctx.get(item.key) : null;
    const id = 'f_' + item.key;
    switch (item.type) {
      case 'toggle': {
        // ui-kit switch: a real <button role="switch"> (the row label points at it with for=)
        const b = h('button', { type: 'button', class: 'ui-switch', role: 'switch', id, 'aria-checked': v ? 'true' : 'false' });
        b.addEventListener('click', () => {
          const on = b.getAttribute('aria-checked') !== 'true';
          b.setAttribute('aria-checked', String(on));
          ctx.set(item.key, on);
        });
        return b;
      }
      case 'number': {
        const i = h('input', { type: 'number', class: 'ui-input', min: item.min, max: item.max, step: item.step, id });
        i.value = v;
        i.addEventListener('change', () => {
          let n = parseFloat(i.value);
          if (!isFinite(n)) n = item.def;
          n = Math.min(item.max, Math.max(item.min, n));
          i.value = n; ctx.set(item.key, n);
        });
        return i;
      }
      case 'range': {
        const out = h('span', { class: 'rv ui-num' }, String(v));
        const i = h('input', { type: 'range', min: item.min, max: item.max, step: item.step, id });
        i.value = v;
        i.addEventListener('input', () => { out.textContent = i.value; ctx.set(item.key, parseFloat(i.value)); });
        return [i, out];
      }
      case 'select': {
        const s = h('select', { id, class: 'ui-input ui-select' }, item.options.map((o) => h('option', { value: o[0] }, YTX.tr.option(item, o))));
        s.value = v;
        s.addEventListener('change', () => ctx.set(item.key, s.value));
        return s;
      }
      case 'text': {
        const i = h('input', { type: 'text', class: 'ui-input', id, spellcheck: 'false' });
        i.value = v;
        i.addEventListener('input', () => ctx.set(item.key, i.value));
        return i;
      }
      case 'textarea': {
        const t = h('textarea', { id, class: 'ui-input ui-textarea', spellcheck: 'false', rows: 4 });
        t.value = v;
        t.addEventListener('input', () => ctx.set(item.key, t.value));
        return t;
      }
      case 'color': {
        const i = h('input', { type: 'color', class: 'ui-color', id });
        i.value = v;
        i.addEventListener('input', () => ctx.set(item.key, i.value));
        return i;
      }
      case 'shortcut': {
        const box = h('div', { class: 'ui-input keybox', tabindex: '0', role: 'textbox', id, 'aria-label': YTX.tr.label(item) });
        box.dataset.key = item.key;
        const show = () => { const c = ctx.get(item.key); box.textContent = c || YTX.t('ui.off', '(off)'); box.classList.toggle('empty', !c); };
        show();
        box.addEventListener('keydown', (e) => {
          if (e.key === 'Tab' && !e.ctrlKey && !e.altKey && !e.metaKey) return; // keep Tab for moving focus (no keyboard trap)
          e.preventDefault();
          if (e.key === 'Escape' || e.key === 'Backspace' || e.key === 'Delete') { ctx.set(item.key, ''); show(); return; }
          const c = YTX.comboFromEvent(e);
          if (c) { ctx.set(item.key, c); show(); }
        });
        box.addEventListener('focus', () => { box.textContent = YTX.t('ui.pressKey', 'Press a key…'); });
        box.addEventListener('blur', show);
        return box;
      }
      case 'action':
        return h('button', { class: 'ui-btn' + (item.danger ? ' ui-btn--danger' : ''), onclick: () => ctx.run(item.id) }, YTX.tr.label(item));
      default:
        return null;
    }
  }

  // Rows whose dependency is not met: dimmed and out of the tab order / accessibility tree
  function setDisabled(el, off) {
    el.classList.toggle('disabled', off);
    el.inert = off;
    if (off) el.setAttribute('aria-disabled', 'true'); else el.removeAttribute('aria-disabled');
  }

  YTX.h = h;
  YTX.setDisabled = setDisabled;
  YTX.control = control;
})(typeof globalThis !== 'undefined' ? globalThis : window);
