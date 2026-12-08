// Small UI helpers shared by the views: DOM shortcuts, toasts, bottom sheets, app chrome.
import { icon } from './icons.js';

export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => [...r.querySelectorAll(s)];
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));

let toastTimer = null;
export function toast(msg, action) {
  const el = $('#toast');
  el.innerHTML = `<span>${esc(msg)}</span>${action ? `<button type="button">${esc(action.label)}</button>` : ''}`;
  if (action) el.querySelector('button').onclick = () => { el.classList.remove('show'); action.onClick(); };
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), action ? 5000 : 2600);
}

// Bottom sheet with a list of actions. Resolves with the chosen action's value (or null).
export function sheet({ title = '', body = '', actions = [] }) {
  return new Promise((resolve) => {
    const root = document.createElement('div');
    root.className = 'sheet-backdrop';
    root.innerHTML = `<div class="sheet" role="dialog" aria-modal="true" aria-label="${esc(title || 'Options')}">
      <div class="grabber"></div>
      ${title ? `<h3>${esc(title)}</h3>` : ''}${body ? `<p class="sheet-body">${esc(body)}</p>` : ''}
      <div class="sheet-actions">
        ${actions.map((a, i) => `<button type="button" class="sheet-btn ${a.danger ? 'danger' : ''} ${a.primary ? 'primary' : ''}" data-i="${i}">${a.icon ? icon(a.icon) : ''}<span>${esc(a.label)}</span></button>`).join('')}
        <button type="button" class="sheet-btn cancel" data-i="-1"><span>Cancel</span></button>
      </div></div>`;
    const close = (val) => {
      root.classList.remove('open');
      setTimeout(() => root.remove(), 220);
      document.removeEventListener('keydown', onKey);
      resolve(val);
    };
    const onKey = (e) => { if (e.key === 'Escape') close(null); };
    root.addEventListener('click', (e) => {
      const b = e.target.closest('[data-i]');
      if (b) { const a = actions[+b.dataset.i]; close(a ? (a.value ?? +b.dataset.i) : null); } else if (e.target === root) close(null);
    });
    document.addEventListener('keydown', onKey);
    document.body.append(root);
    requestAnimationFrame(() => root.classList.add('open'));
    root.querySelector('.sheet-btn')?.focus({ preventScroll: true });
  });
}

export async function confirmSheet(title, body, okLabel, danger = true) {
  return (await sheet({ title, body, actions: [{ label: okLabel, danger, primary: !danger, value: true, icon: danger ? 'trash-2' : 'check' }] })) === true;
}

// Top app bar + bottom tab bar for each view.
export function chrome({ title = '', back = null, actions = '', large = false, tab = null, sub = '' }) {
  const bar = $('#appbar');
  bar.className = 'appbar' + (large ? ' large' : '');
  bar.innerHTML = `
    ${back ? `<a class="icon-btn" href="${back}" aria-label="Back">${icon('arrow-left')}</a>` : `<span class="brand-mark" aria-hidden="true"><img src="./icons/icon-192.png" alt=""></span>`}
    <div class="appbar-title"><h1>${esc(title)}</h1>${sub ? `<span class="appbar-sub" id="appbarSub">${sub}</span>` : '<span class="appbar-sub" id="appbarSub"></span>'}</div>
    <div class="appbar-actions">${actions}</div>`;
  const tabs = $('#tabbar');
  tabs.hidden = !tab;
  document.body.classList.toggle('has-tabs', !!tab);
  $$('a', tabs).forEach((a) => a.classList.toggle('active', a.dataset.tab === tab));
}

export function debounce(fn, ms) {
  let t = null;
  const d = (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); };
  d.cancel = () => clearTimeout(t);
  return d;
}

// Opens the file picker. Resolves with a File (or an array of Files when `multiple`), or null if cancelled.
export function pickFile({ accept = 'image/*', capture = false, multiple = false } = {}) {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.multiple = multiple;
    if (capture) input.setAttribute('capture', 'environment');
    input.style.display = 'none';
    input.onchange = () => {
      const files = [...(input.files || [])];
      resolve(multiple ? (files.length ? files : null) : files[0] || null);
      input.remove();
    };
    input.addEventListener('cancel', () => { resolve(null); input.remove(); });
    document.body.append(input);
    input.click();
  });
}

// Full-screen "working" card for longer jobs (AI analysis). Returns { set(text), close() }.
export function busy(text) {
  const el = document.createElement('div');
  el.className = 'busy-backdrop';
  el.setAttribute('role', 'status');
  el.setAttribute('aria-live', 'polite');
  el.innerHTML = `<div class="busy-card">${icon('loader-circle', 'spin')}<b></b><small>This can take up to a minute.</small></div>`;
  const label = el.querySelector('b');
  label.textContent = text;
  document.body.append(el);
  requestAnimationFrame(() => el.classList.add('open'));
  return {
    set: (t) => { label.textContent = t; },
    close: () => { el.classList.remove('open'); setTimeout(() => el.remove(), 200); },
  };
}

// Full-screen view of a finished design, for checking it on a phone. Pinch or double-tap to zoom,
// drag to look around when zoomed; close with ✕, Escape, or the phone's Back button.
export async function fullView(canvas, label = '') {
  const blob = await new Promise((r) => canvas.toBlob(r, 'image/jpeg', 0.92));
  if (!blob) return;
  const url = URL.createObjectURL(blob);
  const el = document.createElement('div');
  el.className = 'fullview';
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-modal', 'true');
  el.setAttribute('aria-label', 'Full-screen preview');
  el.innerHTML = `
    <div class="fullview-bar"><span>${esc(label)}</span><button class="icon-btn" aria-label="Close full screen">${icon('x')}</button></div>
    <div class="fullview-stage"><img alt="Full-screen preview of the design" src="${url}" draggable="false"></div>
    <p class="fullview-hint">Pinch or double-tap to zoom</p>`;
  const img = el.querySelector('img');
  const stage = el.querySelector('.fullview-stage');
  document.body.append(el);
  document.body.classList.add('fullview-open');
  requestAnimationFrame(() => el.classList.add('open'));

  // Zoom and pan as a transform on the fitted image; the image always covers what it covered at 1x.
  let scale = 1, tx = 0, ty = 0;
  const clampPan = () => {
    const w = img.clientWidth, h = img.clientHeight, sw = stage.clientWidth, sh = stage.clientHeight;
    const mx = Math.max(0, (w * scale - sw) / 2), my = Math.max(0, (h * scale - sh) / 2);
    tx = Math.min(mx, Math.max(-mx, tx)); ty = Math.min(my, Math.max(-my, ty));
  };
  const apply = (animate) => {
    if (scale <= 1.01) { scale = 1; tx = 0; ty = 0; }
    clampPan();
    img.style.transition = animate ? 'transform .2s ease' : 'none';
    img.style.transform = `translate(${tx}px, ${ty}px) scale(${scale})`;
    el.classList.toggle('zoomed', scale > 1);
  };
  // Zooms to `next` keeping the point (px, py) — relative to the stage center — under the finger.
  const zoomAt = (next, px, py, animate) => {
    next = Math.min(5, Math.max(1, next));
    const k = next / scale;
    tx = px - (px - tx) * k; ty = py - (py - ty) * k;
    scale = next;
    apply(animate);
  };
  const center = (x, y) => { const r = stage.getBoundingClientRect(); return [x - r.left - r.width / 2, y - r.top - r.height / 2]; };

  const pts = new Map();
  let pinch = null, lastTap = 0, moved = false;
  stage.addEventListener('pointerdown', (e) => {
    try { stage.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    moved = false;
    if (pts.size === 2) {
      const [a, b] = [...pts.values()];
      pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), s: scale };
    }
  });
  stage.addEventListener('pointermove', (e) => {
    const prev = pts.get(e.pointerId);
    if (!prev) return;
    const cur = { x: e.clientX, y: e.clientY };
    pts.set(e.pointerId, cur);
    if (pts.size === 2 && pinch) {
      const [a, b] = [...pts.values()];
      const [px, py] = center((a.x + b.x) / 2, (a.y + b.y) / 2);
      zoomAt(pinch.s * (Math.hypot(a.x - b.x, a.y - b.y) / pinch.d), px, py, false);
      moved = true;
    } else if (pts.size === 1 && scale > 1) {
      tx += cur.x - prev.x; ty += cur.y - prev.y;
      apply(false);
      if (Math.abs(cur.x - prev.x) + Math.abs(cur.y - prev.y) > 2) moved = true;
    }
  });
  const up = (e) => {
    if (!pts.has(e.pointerId)) return;
    pts.delete(e.pointerId);
    if (pts.size < 2) pinch = null;
    if (pts.size || moved || e.type === 'pointercancel') return;
    const now = Date.now();
    if (now - lastTap < 300) {
      const [px, py] = center(e.clientX, e.clientY);
      if (scale > 1) { scale = 1; apply(true); } else zoomAt(2.5, px, py, true);
      lastTap = 0;
    } else lastTap = now;
  };
  stage.addEventListener('pointerup', up);
  stage.addEventListener('pointercancel', up);
  stage.addEventListener('wheel', (e) => {
    e.preventDefault();
    const [px, py] = center(e.clientX, e.clientY);
    zoomAt(scale * Math.exp(-e.deltaY / 300), px, py, false);
  }, { passive: false });
  const onResize = () => apply(false);
  addEventListener('resize', onResize);

  // The phone's Back button closes the view instead of leaving the screen.
  history.pushState({ fullview: true }, '');
  let closed = false;
  const close = (fromBack) => {
    if (closed) return;
    closed = true;
    removeEventListener('popstate', onPop);
    removeEventListener('resize', onResize);
    document.removeEventListener('keydown', onKey);
    document.body.classList.remove('fullview-open');
    el.classList.remove('open');
    setTimeout(() => { el.remove(); URL.revokeObjectURL(url); }, 200);
    if (!fromBack) history.back();
  };
  const onPop = () => close(true);
  const onKey = (e) => { if (e.key === 'Escape') close(false); };
  addEventListener('popstate', onPop);
  document.addEventListener('keydown', onKey);
  el.querySelector('.fullview-bar button').onclick = () => close(false);
  el.querySelector('.fullview-bar button').focus({ preventScroll: true });
}
