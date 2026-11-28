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
      d.innerHTML =
        '<form method="dialog"><div class="ui-dialog__body"><h2 class="ui-dialog__title"></h2><p class="ui-dialog__text"></p></div>' +
        '<div class="ui-dialog__foot"><button class="ui-btn" value="no" type="submit"></button><button class="ui-btn" value="ok" type="submit"></button></div></form>';
      d.querySelector('h2').id = tid;
      d.querySelector('h2').textContent = o.title || 'Emin misin?';
      const p = d.querySelector('p');
      if (o.text) p.textContent = o.text; else p.remove();
      const [no, ok] = d.querySelectorAll('button');
      no.textContent = o.cancel || 'Vazgeç';
      ok.textContent = o.ok || 'Tamam';
      ok.classList.add(o.danger ? 'ui-btn--danger' : 'ui-btn--primary');
      let inp = null;
      if (o.input) {
        const f = document.createElement('label');
        f.className = 'ui-field';
        f.style.marginTop = 'var(--space-3)';
        f.innerHTML = '<span class="ui-label"></span><input class="ui-input" autocomplete="off">';
        f.firstChild.textContent = o.input.label || '';
        if (!o.input.label) f.firstChild.classList.add('ui-sr');
        inp = f.lastChild;
        inp.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); ok.click(); } });   // Enter = Tamam (varsayılan düğme "Vazgeç" olurdu)
        inp.value = o.input.value || '';
        inp.placeholder = o.input.placeholder || '';
        d.querySelector('.ui-dialog__body').append(f);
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
