/* ui-kit ui.js — küçük yardımcılar: UI.confirm (yerel confirm/prompt yerine), UI.tabs (WAI-ARIA sekme klavyesi).
   Bağımlılık yok; base.css ister. window.UI ad alanına ekler. */
(function () {
  'use strict';
  const UI = (window.UI = window.UI || {});

  /* UI.confirm({title, text, ok:'Tamam', cancel:'Vazgeç', danger:false, input:{value,placeholder,label}})
     -> Promise<boolean> ya da input verilirse Promise<string|null>. Esc / dışa tık = vazgeç. */
  UI.confirm = function (o = {}) {
    return new Promise((resolve) => {
      const d = document.createElement('dialog');
      d.className = 'ui-dialog';
      const tid = 'uiD' + Math.random().toString(36).slice(2, 8);
      d.setAttribute('aria-labelledby', tid);
      const form = document.createElement('form');
      form.method = 'dialog';
      const body = document.createElement('div');
      body.className = 'ui-dialog__body';
      const h2 = document.createElement('h2');
      h2.className = 'ui-dialog__title';
      h2.id = tid;
      h2.textContent = o.title || 'Emin misin?';
      body.appendChild(h2);
      if (o.text) {
        const p = document.createElement('p');
        p.className = 'ui-dialog__text';
        p.textContent = o.text;
        body.appendChild(p);
      }
      const foot = document.createElement('div');
      foot.className = 'ui-dialog__foot';
      const no = document.createElement('button');
      no.className = 'ui-btn';
      no.value = 'no';
      no.type = 'submit';
      no.textContent = o.cancel || 'Vazgeç';
      const ok = document.createElement('button');
      ok.className = 'ui-btn ' + (o.danger ? 'ui-btn--danger' : 'ui-btn--primary');
      ok.value = 'ok';
      ok.type = 'submit';
      ok.textContent = o.ok || 'Tamam';
      foot.append(no, ok);
      form.append(body, foot);
      d.appendChild(form);
      let inp = null;
      if (o.input) {
        const f = document.createElement('label');
        f.className = 'ui-field';
        f.style.marginTop = 'var(--space-3)';
        const sp = document.createElement('span');
        sp.className = 'ui-label';
        sp.textContent = o.input.label || '';
        if (!o.input.label) sp.classList.add('ui-sr');
        inp = document.createElement('input');
        inp.className = 'ui-input';
        inp.autocomplete = 'off';
        inp.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); ok.click(); } });   // Enter = Tamam (varsayılan düğme "Vazgeç" olurdu)
        inp.value = o.input.value || '';
        inp.placeholder = o.input.placeholder || '';
        f.append(sp, inp);
        body.append(f);
      }
      d.addEventListener('click', (e) => { if (e.target === d) d.close('no'); });   // zemin tıkı
      d.addEventListener('close', () => {
        const yes = d.returnValue === 'ok';
        resolve(inp ? (yes ? inp.value : null) : yes);
        setTimeout(() => d.remove(), 300);
      }, { once: true });
      document.body.append(d);
      d.showModal();
      (inp || (o.danger ? no : ok)).focus();   // tehlikeli işlemde odak "Vazgeç"te
    });
  };

  /* UI.tabs(tablist): ←/→ (dikeyde ↑/↓), Home/End; aria-controls ile panel gösterir. Otomatik etkinleştirme. */
  UI.tabs = function (list, onChange) {
    const tabs = () => [...list.querySelectorAll('[role=tab]')];
    const vertical = list.getAttribute('aria-orientation') === 'vertical';
    function select(t, focus) {
      tabs().forEach((x) => {
        const on = x === t;
        x.setAttribute('aria-selected', on);
        x.tabIndex = on ? 0 : -1;
        const pn = x.getAttribute('aria-controls') && document.getElementById(x.getAttribute('aria-controls'));
        if (pn) pn.hidden = !on;
      });
      if (focus) t.focus();
      onChange && onChange(t);
    }
    list.addEventListener('click', (e) => { const t = e.target.closest('[role=tab]'); if (t && list.contains(t)) select(t); });
    list.addEventListener('keydown', (e) => {
      const all = tabs(), i = all.indexOf(document.activeElement);
      if (i < 0) return;
      const next = vertical ? 'ArrowDown' : 'ArrowRight', prev = vertical ? 'ArrowUp' : 'ArrowLeft';
      let j = null;
      if (e.key === next) j = (i + 1) % all.length;
      else if (e.key === prev) j = (i - 1 + all.length) % all.length;
      else if (e.key === 'Home') j = 0;
      else if (e.key === 'End') j = all.length - 1;
      if (j === null) return;
      e.preventDefault();
      select(all[j], true);
    });
    select(tabs().find((t) => t.getAttribute('aria-selected') === 'true') || tabs()[0]);
    return { select: (t) => select(t) };
  };
})();
