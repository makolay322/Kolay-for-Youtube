/* ui-kit toast.js — Sonner (sonner.emilkowal.ski) davranışının bağımlılıksız vanilla karşılığı.
   - Yığın: en yeni önde, arkadakiler küçülüp hafifçe görünür (metinleri gizli => üst üste binen okunmaz yazı yok).
   - Üstüne gelince / odakta / dokununca yığın açılır, tüm toastlar ayrı ayrı okunur; açıkken ve sekme gizliyken süreler durur.
   - Girdiği yönde (alt konumda aşağı) kaydırarak kapatılır: mesafe > 45 px ya da hız > 0.11 px/ms.
   - Ekran okuyucu: kalıcı polite/assertive canlı bölgeye yazılır (hata = assertive). Alt+T toast'lara odaklanır, Esc odaktan çıkar.
   API: UI.toast(msg, {type, description, duration, action:{label,onClick}, id}) -> id
        UI.toast.success|error|warning|info|loading(msg, opts) · UI.toast.promise(p, {loading, success, error})
        UI.toast.update(id, opts) · UI.toast.dismiss(id?) · UI.toast.config({position, visible, offset})  */
(function () {
  'use strict';
  const UI = (window.UI = window.UI || {});
  const cfg = { position: 'bottom-center', visible: 3, gap: 8, peek: 12, duration: 4000, errorDuration: 6500 };
  const ICON = {
    success: '<path d="M20 6 9 17l-5-5"/>',
    error: '<circle cx="12" cy="12" r="9"/><path d="M12 8v4.5M12 16h.01"/>',
    warning: '<path d="M10.3 3.9 2.4 18a2 2 0 0 0 1.7 3h15.8a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z"/><path d="M12 9v4M12 17h.01"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>',
    loading: '<path d="M12 3a9 9 0 1 0 9 9"/>',
    default: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>'
  };
  const X = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg>';
  let root, ol, live, liveA, expanded = false, seq = 0;
  const toasts = []; // en yeni başta

  function mount() {
    if (root) return;
    root = document.createElement('section');
    root.className = 'ui-toaster';
    root.dataset.pos = cfg.position;
    root.setAttribute('aria-label', 'Bildirimler (Alt+T)');
    root.tabIndex = -1;
    ol = document.createElement('ol');
    live = document.createElement('div'); live.className = 'ui-sr'; live.setAttribute('aria-live', 'polite');
    liveA = document.createElement('div'); liveA.className = 'ui-sr'; liveA.setAttribute('aria-live', 'assertive');
    root.append(ol, live, liveA);
    document.body.append(root);
    ol.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse') setExpanded(true); });
    ol.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse' && !root.contains(document.activeElement)) setExpanded(false); });
    root.addEventListener('focusin', () => setExpanded(true));
    root.addEventListener('focusout', (e) => { if (!root.contains(e.relatedTarget)) setExpanded(false); });
    root.addEventListener('keydown', (e) => { if (e.key === 'Escape') { document.activeElement.blur(); setExpanded(false); } });
    addEventListener('keydown', (e) => {
      if (e.altKey && (e.key === 't' || e.key === 'T') && toasts.length) { e.preventDefault(); (ol.querySelector('button') || root).focus(); }
    });
    document.addEventListener('visibilitychange', () => toasts.forEach(document.hidden ? pause : resume));
  }

  function setExpanded(v) {
    if (expanded === v) return;
    expanded = v;
    toasts.forEach(v ? pause : resume);
    layout();
  }

  function announce(t) {
    const r = t.type === 'error' ? liveA : live;
    r.textContent = '';
    setTimeout(() => { r.textContent = t.msg + (t.description ? '. ' + t.description : ''); }, 50);
  }

  function svgFrom(str) {
    const d = new DOMParser().parseFromString(str.replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg"'), 'image/svg+xml');
    return document.importNode(d.documentElement, true);
  }

  function render(t) {
    const el = t.el;
    el.dataset.type = t.type;
    const inEl = document.createElement('div'); inEl.className = 'ui-toast__in';
    inEl.append(svgFrom('<svg class="ui-toast__ico" viewBox="0 0 24 24" aria-hidden="true">' + (ICON[t.type] || ICON.default) + '</svg>'));
    const tx = document.createElement('div'); tx.className = 'ui-toast__txt'; tx.append(document.createElement('span'));
    inEl.append(tx);
    el.replaceChildren(inEl);
    const txt = el.querySelector('.ui-toast__txt');
    txt.firstChild.textContent = t.msg;
    if (t.description) { const d = document.createElement('span'); d.className = 'ui-toast__desc'; d.textContent = t.description; txt.append(d); }
    const inner = el.firstChild;
    if (t.action) {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'ui-btn ui-btn--sm ui-toast__act'; b.textContent = t.action.label;
      b.onclick = (e) => { e.stopPropagation(); t.action.onClick && t.action.onClick(); dismiss(t.id); };
      inner.append(b);
    }
    const x = document.createElement('button');
    x.type = 'button'; x.className = 'ui-toast__x'; x.append(svgFrom(X)); x.setAttribute('aria-label', 'Kapat');
    x.onclick = (e) => { e.stopPropagation(); dismiss(t.id); };
    inner.append(x);
  }

  function timer(t) {
    clearTimeout(t.tm);
    if (t.type === 'loading' || t.duration === Infinity) return;
    t.left = t.left ?? t.duration;
    if (expanded || document.hidden) return;
    t.start = Date.now();
    t.tm = setTimeout(() => dismiss(t.id), t.left);
  }
  function pause(t) { if (t.start) { clearTimeout(t.tm); t.left = Math.max(800, t.left - (Date.now() - t.start)); t.start = 0; } }
  function resume(t) { if (!t.start && !t.gone) timer(t); }

  function layout() {
    const list = toasts.filter((t) => !t.gone);
    const sign = cfg.position.startsWith('top') ? 1 : -1;
    list.forEach((t) => (t.h = t.el.firstChild.offsetHeight + 2));
    const front = list[0] ? list[0].h : 0;
    let off = 0;
    list.forEach((t, i) => {
      const s = t.el.style, hidden = i >= cfg.visible;
      if (expanded) { t.ty = sign * off; t.sc = 1; off += t.h + cfg.gap; }
      else { t.ty = sign * i * cfg.peek; t.sc = 1 - i * 0.05; }
      if (!t.mounted || t.drag) return;
      s.height = (expanded ? t.h : front) + 'px';
      t.el.firstChild.style.opacity = expanded || i === 0 ? 1 : 0;
      s.transform = 'translateY(' + t.ty + 'px) scale(' + t.sc + ')';
      s.opacity = hidden ? 0 : 1;
      s.pointerEvents = hidden ? 'none' : '';
      s.zIndex = list.length - i;
      t.el.toggleAttribute('inert', hidden || (!expanded && i > 0));
      if (i > 0 && !expanded) t.el.setAttribute('aria-hidden', 'true'); else t.el.removeAttribute('aria-hidden');
    });
    const n = Math.min(list.length, cfg.visible);
    ol.style.height = (expanded ? Math.max(0, off - cfg.gap) : front + (n > 1 ? (n - 1) * cfg.peek : 0)) + 'px';
  }

  function swipe(t) {
    const el = t.el;
    let y0 = 0, x0 = 0, t0 = 0, dy = 0, active = false;
    const dir = cfg.position.startsWith('top') ? -1 : 1; // kapanma yönü (girdiği yön)
    el.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || e.target.closest('button')) return;
      active = true; y0 = e.clientY; x0 = e.clientX; t0 = performance.now(); dy = 0;
      el.setPointerCapture(e.pointerId);
    });
    el.addEventListener('pointermove', (e) => {
      if (!active) return;
      const raw = (e.clientY - y0) * dir;
      if (!t.drag && Math.abs(raw) < 4 && Math.abs(e.clientX - x0) < 4) return;
      t.drag = true; el.dataset.dragging = '';
      dy = raw > 0 ? raw : -Math.sqrt(-raw) * 2; // ters yönde lastik direnç
      el.style.transform = 'translateY(' + ((t.ty || 0) + dir * dy) + 'px) scale(' + (t.sc || 1) + ')';
    });
    const end = () => {
      if (!active) return;
      active = false;
      const wasDrag = t.drag;
      t.drag = false; delete el.dataset.dragging;
      const v = dy / Math.max(1, performance.now() - t0);
      if (wasDrag && (dy > 45 || v > 0.11)) { t.swiped = true; el.style.transform = 'translateY(' + ((t.ty || 0) + dir * (dy + 80)) + 'px) scale(' + (t.sc || 1) + ')'; dismiss(t.id); return; }
      if (!wasDrag && matchMedia('(pointer:coarse)').matches) setExpanded(!expanded); // dokunma: yığını aç/kapa
      layout();
    };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
  }

  function toast(msg, o = {}) {
    mount();
    const type = o.type || 'default';
    // aynı ileti 1 sn içinde tekrar gelirse yeni toast açma, mevcut olanı tazele
    const dup = !o.id && toasts.find((t) => !t.gone && t.msg === msg && t.type === type && Date.now() - t.born < 1000);
    if (dup) { dup.left = dup.duration; timer(dup); return dup.id; }
    if (o.id != null && toasts.some((t) => t.id === o.id && !t.gone)) return update(o.id, Object.assign({ msg }, o));
    const t = {
      id: o.id != null ? o.id : ++seq, msg: String(msg), type, description: o.description, action: o.action, born: Date.now(),
      duration: o.duration != null ? o.duration : type === 'error' ? cfg.errorDuration : cfg.duration
    };
    t.el = document.createElement('li');
    t.el.className = 'ui-toast';
    render(t);
    const sign = cfg.position.startsWith('top') ? -1 : 1;
    t.el.style.transform = 'translateY(' + sign * 100 + '%)';
    t.el.style.opacity = 0;
    ol.prepend(t.el);
    toasts.unshift(t);
    swipe(t);
    announce(t);
    requestAnimationFrame(() => requestAnimationFrame(() => { t.mounted = true; layout(); }));
    layout();
    timer(t);
    return t.id;
  }

  function update(id, o) {
    const t = toasts.find((x) => x.id === id && !x.gone);
    if (!t) return toast(o.msg || '', o);
    if (o.msg != null) t.msg = String(o.msg);
    ['type', 'description', 'action'].forEach((k) => { if (k in o) t[k] = o[k]; });
    t.duration = o.duration != null ? o.duration : t.type === 'error' ? cfg.errorDuration : cfg.duration;
    t.left = t.duration; t.start = 0;
    render(t); announce(t); layout(); timer(t);
    return id;
  }

  function dismiss(id) {
    toasts.filter((t) => !t.gone && (id == null || t.id === id)).forEach((t) => {
      t.gone = true; clearTimeout(t.tm);
      t.el.style.opacity = 0;
      if (!t.swiped) t.el.style.transform = 'translateY(' + (t.ty || 0) + 'px) scale(' + (t.sc || 1) * 0.94 + ')';
      t.el.setAttribute('inert', '');
      setTimeout(() => { t.el.remove(); toasts.splice(toasts.indexOf(t), 1); if (!toasts.length) setExpanded(false); }, 420);
    });
    layout();
  }

  toast.update = update;
  toast.dismiss = dismiss;
  ['success', 'error', 'warning', 'info', 'loading'].forEach((k) => (toast[k] = (m, o = {}) => toast(m, Object.assign({}, o, { type: k }))));
  toast.promise = function (p, m = {}) {
    const id = toast.loading(m.loading || 'İşleniyor…');
    Promise.resolve(typeof p === 'function' ? p() : p).then(
      (v) => update(id, { type: 'success', msg: typeof m.success === 'function' ? m.success(v) : m.success || 'Tamam' }),
      (e) => update(id, { type: 'error', msg: typeof m.error === 'function' ? m.error(e) : m.error || 'Başarısız' })
    );
    return id;
  };
  toast.config = function (o) {
    Object.assign(cfg, o);
    if (root) root.dataset.pos = cfg.position;
    if (o.offset != null) document.documentElement.style.setProperty('--ui-toast-offset', o.offset);
  };
  UI.toast = toast;
})();
