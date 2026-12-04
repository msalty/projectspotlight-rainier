// Canvas rendering engine. Templates are laid out in relative units so every template
// works at every output size (square, portrait, story, landscape).
import qrcode from '../vendor/qrcode.mjs';
import { FONT_STYLES, SIZES, ELEMENT_SIZES, tradeById } from './presets.js';
import { iconImage } from './icons.js';
import { imageFor } from './images.js';

// ---------------------------------------------------------------- color helpers
function rgb(hex) {
  let h = String(hex || '#000').replace('#', '');
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  const n = parseInt(h, 16) || 0;
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function luminance(hex) {
  const [r, g, b] = rgb(hex).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
export const onColor = (hex) => (luminance(hex) > 0.42 ? '#0f172a' : '#ffffff');
export function rgba(hex, a) { const [r, g, b] = rgb(hex); return `rgba(${r},${g},${b},${a})`; }
function mix(a, b, t) {
  const A = rgb(a), B = rgb(b);
  return '#' + A.map((v, i) => Math.round(v + (B[i] - v) * t).toString(16).padStart(2, '0')).join('');
}

// ---------------------------------------------------------------- fonts
const BODY = { family: 'Inter', weight: '400', line: 1.3, track: 0 };
let fontsReady = null;
function ensureFonts() {
  if (!fontsReady) {
    const specs = Object.values(FONT_STYLES).map((f) => `${f.weight} 40px "${f.family}"`)
      .concat(['400 40px "Inter"', '600 40px "Inter"', '800 40px "Inter"',
        'italic 800 40px "Barlow Condensed"', 'italic 600 40px "Barlow Condensed"', '400 40px "Kaushan Script"']);
    fontsReady = Promise.all(specs.map((s) => document.fonts.load(s).catch(() => null)));
  }
  return fontsReady;
}

// ---------------------------------------------------------------- text
function setFont(ctx, size, f) {
  ctx.font = `${f.style || 'normal'} ${f.weight} ${size}px "${f.family}", "Arial Narrow", Arial, sans-serif`;
  if ('letterSpacing' in ctx) ctx.letterSpacing = `${((f.track || 0) * size) / 40}px`;
}

function wrap(ctx, text, maxW) {
  const lines = [];
  let tooWide = false;
  for (const para of String(text || '').split('\n')) {
    const words = para.trim().split(/\s+/).filter(Boolean);
    let line = '';
    for (const w of words) {
      if (ctx.measureText(w).width > maxW) tooWide = true;
      const test = line ? line + ' ' + w : w;
      if (line && ctx.measureText(test).width > maxW) { lines.push(line); line = w; } else line = test;
    }
    lines.push(line);
  }
  while (lines.length > 1 && !lines[lines.length - 1]) lines.pop();
  return { lines, tooWide };
}

function ellipsize(ctx, line, maxW) {
  if (ctx.measureText(line).width <= maxW) return line;
  while (line.length > 1 && ctx.measureText(line + '…').width > maxW) line = line.slice(0, -1);
  return line.trimEnd() + '…';
}

// Draws text into a box, shrinking the font until it fits; truncates with an ellipsis as a last resort.
function fitText(ctx, text, box, o) {
  const f = o.font;
  const lineH = o.line || f.line || 1.2;
  let size = o.max;
  const min = o.min || Math.round(o.max * 0.5);
  const maxLines = o.maxLines || 99;
  const str = o.upper ? String(text || '').toUpperCase() : String(text || '');
  let lines, lh;
  for (;;) {
    setFont(ctx, size, f);
    lh = size * lineH;
    const r = wrap(ctx, str, box.w);
    lines = r.lines;
    const fits = !r.tooWide && lines.length <= maxLines && lines.length * lh <= box.h + 0.5;
    if (fits || size <= min) break;
    size = Math.max(min, Math.floor(size * 0.94));
  }
  const cap = Math.max(1, Math.min(maxLines, Math.floor((box.h + 0.5) / lh)));
  if (lines.length > cap) {
    lines = lines.slice(0, cap);
    lines[cap - 1] = ellipsize(ctx, lines[cap - 1] + '…', box.w).replace(/……$/, '…');
  }
  lines = lines.map((l) => ellipsize(ctx, l, box.w));
  const total = lines.length * lh;
  if (o.dry) return { size, height: total };
  const top = o.valign === 'bottom' ? box.y + box.h - total : o.valign === 'center' ? box.y + (box.h - total) / 2 : box.y;
  const m = ctx.measureText('Hg');
  const asc = m.actualBoundingBoxAscent || size * 0.75, desc = m.actualBoundingBoxDescent || size * 0.2;
  ctx.fillStyle = o.color;
  ctx.textAlign = o.align || 'left';
  ctx.textBaseline = 'alphabetic';
  const x = o.align === 'center' ? box.x + box.w / 2 : o.align === 'right' ? box.x + box.w : box.x;
  if (o.shadow) { ctx.shadowColor = 'rgba(0,0,0,.35)'; ctx.shadowBlur = size * 0.25; ctx.shadowOffsetY = size * 0.04; }
  lines.forEach((l, i) => ctx.fillText(l, x, top + i * lh + (lh - (asc + desc)) / 2 + asc));
  ctx.shadowColor = 'transparent'; ctx.shadowBlur = 0; ctx.shadowOffsetY = 0;
  ctx.textAlign = 'left';
  return { size, top, height: total, bottom: top + total, empty: !str.trim() };
}

// ---------------------------------------------------------------- shapes
function rr(ctx, x, y, w, h, r) {
  r = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function rrPath(x, y, w, h, r) {
  const p = new Path2D();
  p.moveTo(x + r, y); p.arcTo(x + w, y, x + w, y + h, r); p.arcTo(x + w, y + h, x, y + h, r);
  p.arcTo(x, y + h, x, y, r); p.arcTo(x, y, x + w, y, r); p.closePath();
  return p;
}

// ---------------------------------------------------------------- building blocks
function drawIcon(T, name, color, x, y, size) {
  const img = T.icons.get(`${name}|${color}`);
  if (img) T.ctx.drawImage(img, x, y, size, size);
}

function photo(T, key, rect, path) {
  const { ctx } = T;
  const img = T.imgs[key];
  const adj = (T.p.adjust && T.p.adjust[key]) || { fx: 0.5, fy: 0.5, zoom: 1 };
  ctx.save();
  if (path) ctx.clip(path); else { ctx.beginPath(); ctx.rect(rect.x, rect.y, rect.w, rect.h); ctx.clip(); }
  let ow = 0, oh = 0;
  if (img) {
    const s = Math.max(rect.w / img.naturalWidth, rect.h / img.naturalHeight) * (adj.zoom || 1);
    const dw = img.naturalWidth * s, dh = img.naturalHeight * s;
    ow = dw - rect.w; oh = dh - rect.h;
    ctx.drawImage(img, rect.x - ow * (adj.fx ?? 0.5), rect.y - oh * (adj.fy ?? 0.5), dw, dh);
  } else {
    const g = ctx.createLinearGradient(rect.x, rect.y, rect.x + rect.w, rect.y + rect.h);
    g.addColorStop(0, mix(T.col.pri, '#ffffff', key === 'before' ? 0.28 : 0.16));
    g.addColorStop(1, mix(T.col.pri, '#000000', 0.25));
    ctx.fillStyle = g;
    ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
    const s = Math.min(rect.w, rect.h) * 0.22;
    const cx = rect.x + rect.w / 2, cy = rect.y + rect.h / 2;
    ctx.globalAlpha = 0.35;
    drawIcon(T, 'camera', '#ffffff', cx - s / 2, cy - s * 0.75, s);
    ctx.globalAlpha = 0.7;
    fitText(ctx, T.phLabel ? T.phLabel(key) : key.startsWith('x:') ? 'Photo' : `Add ${key} photo`, { x: rect.x + 10, y: cy + s * 0.4, w: rect.w - 20, h: s * 0.5 },
      { font: { ...BODY, weight: '600' }, max: Math.round(s * 0.26), color: '#ffffff', align: 'center', maxLines: 1 });
    ctx.globalAlpha = 1;
  }
  ctx.restore();
  T.slots.push({ key, x: rect.x, y: rect.y, w: rect.w, h: rect.h, path, ow, oh });
}

// Small uppercase label; returns its width.
function label(T, text, x, y, size, color, align = 'left') {
  const { ctx } = T;
  setFont(ctx, size, { family: 'Inter', weight: '800', track: 5 });
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.fillText(String(text).toUpperCase(), x, y);
  const w = ctx.measureText(String(text).toUpperCase()).width;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  return w;
}

// Rounded pill with optional icon; returns width.
function pill(T, text, x, y, o) {
  const { ctx } = T;
  const h = o.h, size = Math.round(h * 0.42), padX = h * 0.45;
  setFont(ctx, size, { family: 'Inter', weight: o.weight || '800', track: o.track ?? 4 });
  const str = o.upper === false ? text : String(text).toUpperCase();
  const tw = ctx.measureText(str).width;
  const iw = o.icon ? h * 0.5 + h * 0.18 : 0;
  const w = padX * 2 + iw + tw;
  if (o.measure) return w;
  const px = o.align === 'right' ? x - w : o.align === 'center' ? x - w / 2 : x;
  ctx.fillStyle = o.bg;
  rr(ctx, px, y, w, h, h / 2);
  ctx.fill();
  if (o.icon) drawIcon(T, o.icon, o.iconColor || o.color, px + padX, y + h * 0.25, h * 0.5);
  ctx.fillStyle = o.color;
  ctx.textBaseline = 'middle';
  ctx.fillText(str, px + padX + iw, y + h / 2 + 1);
  ctx.textBaseline = 'alphabetic';
  return w;
}

function badgeItems(T) {
  const c = T.c, items = [];
  if (c.rating) items.push({ text: `${c.rating} Rated`, icon: 'star-fill' });
  if (c.years) items.push({ text: `${c.years}+ Years`, icon: 'award' });
  for (const b of c.badges || []) items.push({ text: b, icon: 'shield-check' });
  if (c.license) items.push({ text: `Lic. ${c.license}`, icon: 'badge-check' });
  return items;
}

// Flowing row(s) of badge pills; returns height used.
function badges(T, x, y, maxW, o = {}) {
  if (!T.p.show.badges) return 0;
  const items = badgeItems(T);
  if (!items.length) return 0;
  const h = o.h || 46 * T.u, gap = h * 0.25, rows = o.rows || 1;
  const bg = o.bg || rgba(o.on || T.col.onPri, 0.12);
  const color = o.color || o.on || T.col.onPri;
  let row = 0, cx = 0;
  const placed = [[]];
  for (const it of items) {
    const w = pill(T, it.text, 0, 0, { h, measure: true, icon: it.icon, weight: '700', track: 2 });
    if (cx && cx + w > maxW) { if (++row >= rows) break; placed.push([]); cx = 0; }
    if (w > maxW) continue;
    placed[row].push({ ...it, w, x: cx });
    cx += w + gap;
  }
  placed.forEach((r, i) => {
    const rowW = r.reduce((s, it) => s + it.w + gap, -gap);
    const off = o.align === 'center' ? (maxW - rowW) / 2 : 0;
    r.forEach((it) => pill(T, it.text, x + off + it.x, y + i * (h + gap), { h, bg, color, icon: it.icon, iconColor: T.col.acc2, weight: '700', track: 2 }));
  });
  return placed.filter((r) => r.length).length * (h + gap) - gap;
}

function initials(name) {
  return (String(name || 'Your Company').match(/\b[A-Za-z0-9]/g) || ['P']).slice(0, 2).join('').toUpperCase();
}

// Logo (on an optional white chip) or a monogram; returns width drawn.
function logo(T, x, y, h, o = {}) {
  const { ctx } = T;
  if (!T.p.show.logo && !o.force) return 0;
  const img = T.imgs.logo;
  if (img) {
    const chip = T.c.logoChip;
    const inner = chip ? h * 0.76 : h;
    const iw = Math.min(inner * (img.naturalWidth / img.naturalHeight), o.maxW ? o.maxW - (chip ? h * 0.24 : 0) : inner * 3.2);
    const ih = Math.min(inner, iw * (img.naturalHeight / img.naturalWidth));
    const w = chip ? iw + h * 0.24 : iw;
    const px = o.align === 'right' ? x - w : o.align === 'center' ? x - w / 2 : x;
    if (chip) {
      ctx.fillStyle = '#ffffff';
      ctx.shadowColor = 'rgba(0,0,0,.18)'; ctx.shadowBlur = h * 0.12; ctx.shadowOffsetY = h * 0.03;
      rr(ctx, px, y, w, h, h * 0.2); ctx.fill();
      ctx.shadowColor = 'transparent'; ctx.shadowBlur = 0; ctx.shadowOffsetY = 0;
    }
    ctx.drawImage(img, px + (w - iw) / 2, y + (h - ih) / 2, iw, ih);
    return w;
  }
  const px = o.align === 'right' ? x - h : o.align === 'center' ? x - h / 2 : x;
  ctx.fillStyle = T.col.acc;
  rr(ctx, px, y, h, h, h * 0.24); ctx.fill();
  fitText(ctx, initials(T.c.name), { x: px + h * 0.1, y: y + h * 0.12, w: h * 0.8, h: h * 0.76 },
    { font: T.f, max: Math.round(h * 0.5), color: T.col.onAcc, align: 'center', valign: 'center', maxLines: 1, upper: true });
  return h;
}

function contactParts(T) {
  const c = T.c, parts = [];
  if (c.phone) parts.push({ icon: 'phone', text: c.phone });
  if (c.website) parts.push({ icon: 'globe', text: c.website.replace(/^https?:\/\//, '').replace(/\/$/, '') });
  return parts;
}

// Phone + website with icons on one line, shrinking to fit; returns height.
function contact(T, x, y, maxW, o = {}) {
  if (!T.p.show.contact) return 0;
  const { ctx } = T;
  const parts = contactParts(T);
  if (!parts.length) return 0;
  const start = o.size || 28 * T.u;
  let size = start;
  const font = { family: 'Inter', weight: o.weight || '600', track: 0 };
  const gap = () => size * 1.1, isz = () => size * 1.05;
  const width = () => { setFont(ctx, size, font); return parts.reduce((s, p) => s + isz() + size * 0.35 + ctx.measureText(p.text).width, 0) + gap() * (parts.length - 1); };
  while (width() > maxW && size > start * 0.7) size *= 0.94;
  while (width() > maxW && parts.length > 1) parts.pop();
  const total = width();
  let cx = o.align === 'center' ? x + (maxW - total) / 2 : o.align === 'right' ? x + maxW - total : x;
  ctx.textBaseline = 'middle';
  for (const p of parts) {
    drawIcon(T, p.icon, o.iconColor || T.col.acc2, cx, y + (size * 1.3 - isz()) / 2, isz());
    cx += isz() + size * 0.35;
    setFont(ctx, size, font);
    ctx.fillStyle = o.color || T.col.onPri;
    ctx.fillText(p.text, cx, y + size * 0.67);
    cx += ctx.measureText(p.text).width + gap();
  }
  ctx.textBaseline = 'alphabetic';
  return size * 1.3;
}

function qrUrl(T) {
  const u = (T.c.bookingUrl || T.c.website || '').trim();
  if (!u) return '';
  return /^https?:\/\//i.test(u) ? u : 'https://' + u;
}

// QR code on a white rounded tile; returns size drawn (0 if disabled or no URL).
function qr(T, x, y, size, o = {}) {
  const url = qrUrl(T);
  if (!T.p.show.qr || !url) return 0;
  const { ctx } = T;
  const q = qrcode(0, 'M');
  q.addData(url);
  q.make();
  const n = q.getModuleCount();
  const px = o.align === 'right' ? x - size : x;
  ctx.fillStyle = '#ffffff';
  rr(ctx, px, y, size, size, size * 0.08); ctx.fill();
  const pad = size * 0.08, cell = (size - pad * 2) / n;
  ctx.fillStyle = '#0f172a';
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
    if (q.isDark(r, c)) ctx.fillRect(px + pad + c * cell, y + pad + r * cell, Math.ceil(cell), Math.ceil(cell));
  }
  if (o.caption) label(T, o.caption, px + size / 2, y + size + size * 0.13, size * 0.1, o.captionColor || T.col.onPri, 'center');
  return size;
}

// How much taller the footer must be for the chosen logo / QR sizes.
function footScale(T) {
  return Math.max(1, T.p.show.logo ? T.ls : 0, T.p.show.qr && qrUrl(T) ? T.qs : 0);
}

// Logo + company name + contact line, with optional QR at the right edge.
// `h` already includes footScale(); text is sized from the unscaled base height.
function brandFooter(T, x, y, w, h, o = {}) {
  const { ctx, u } = T;
  const on = o.on || T.col.onPri;
  const base = h / footScale(T);
  const qs = qr(T, x + w, y + h - base * T.qs, base * T.qs, { align: 'right' });
  const avail = w - (qs ? qs + 24 * u : 0);
  const lh = base * 0.86 * T.ls;
  const lw = logo(T, x, y + (h - lh) / 2, lh, { maxW: avail * (T.ls > 1 ? 0.6 : 0.45) });
  const tx = x + (lw ? lw + 22 * u : 0), tw = avail - (tx - x);
  const ty = y + (h - base) / 2;
  // Big logo + QR in a narrow panel: skip the name/contact text rather than squeeze it unreadably.
  if (lw && tw < 230 * u) return;
  const hasContact = T.p.show.contact && contactParts(T).length;
  const name = T.c.name || 'Your Company';
  const nameBox = { x: tx, y: ty + (hasContact ? base * 0.06 : base * 0.2), w: tw, h: hasContact ? base * 0.46 : base * 0.6 };
  fitText(ctx, name, nameBox, { font: T.f, max: Math.round(base * (hasContact ? 0.42 : 0.5)), color: on, maxLines: 1, upper: T.f.upper, valign: 'center' });
  if (hasContact) contact(T, tx, ty + base * 0.56, tw, { size: base * 0.26, color: rgba(on, 0.9) });
}

function tagRow(T, x, y, w, size, color) {
  const { ctx } = T;
  const tag = T.p.headline || '';
  let used = tag ? label(T, tag, x, y, size, color) : 0;
  if (T.p.location) {
    const sx = x + (used ? used + size * 1.2 : 0);
    if (sx + size * 4 < x + w) {
      drawIcon(T, 'map-pin', T.col.acc2, sx, y - size * 0.62, size * 1.24);
      setFont(ctx, size * 1.05, { family: 'Inter', weight: '600' });
      ctx.fillStyle = T.col.sub;
      ctx.textBaseline = 'middle';
      ctx.fillText(ellipsize(ctx, T.p.location, x + w - sx - size * 1.6), sx + size * 1.6, y + 1);
      ctx.textBaseline = 'alphabetic';
    }
  }
}

// Title + description + badges + footer flowing top-down inside a panel.
function infoStack(T, box, o = {}) {
  const { u } = T;
  const on = o.on || T.col.onPri;
  const footH = Math.round(Math.min((o.footH ?? Math.min(118 * u, box.h * 0.26)) * footScale(T), box.h * 0.5));
  const labelSize = o.labelSize || 22 * u;
  let y = box.y;
  if (o.tag !== false) { tagRow(T, box.x, y + labelSize * 0.6, box.w, labelSize, T.col.acc2); y += labelSize * 1.2 + 18 * u; }
  const footY = box.y + box.h - footH;
  const badgeH = T.p.show.badges && badgeItems(T).length && o.badges !== false ? (o.badgeH || 44 * u) : 0;
  const bottomLimit = footY - (badgeH ? badgeH + 28 * u : 0) - 26 * u;
  const titleMax = o.titleMax || 88 * u;
  const titleBox = { x: box.x, y, w: box.w, h: Math.max(titleMax, Math.min((bottomLimit - y) * (T.p.description ? 0.55 : 1), titleMax * (o.titleLines || 2) * T.f.line)) };
  const t = fitText(T.ctx, T.p.title || 'Your Project Title', titleBox,
    { font: T.f, max: titleMax, min: titleMax * 0.42, color: on, upper: T.f.upper, maxLines: o.titleLines || 2 });
  y = t.bottom + 16 * u;
  if (T.p.description && bottomLimit - y > 30 * u) {
    fitText(T.ctx, T.p.description, { x: box.x, y, w: box.w * (o.descW || 0.96), h: bottomLimit - y },
      { font: BODY, max: o.descMax || 32 * u, min: Math.max(20 * u, (o.descMax || 32 * u) * 0.8), color: rgba(on, 0.86), maxLines: o.descLines || 4 });
  }
  if (badgeH) badges(T, box.x, footY - badgeH - 26 * u, box.w, { h: badgeH, on, rows: 1 });
  if (o.footer !== false) {
    T.ctx.fillStyle = rgba(on, 0.16);
    T.ctx.fillRect(box.x, footY - 14 * u, box.w, 2 * u);
    brandFooter(T, box.x, footY + 6 * u, box.w, footH - 6 * u, { on });
  }
}

// ---------------------------------------------------------------- before/after photo arrangements
function beforeAfter(T, r, style) {
  const { ctx, u } = T;
  const seam = 12 * u;
  const lh = 48 * u, lp = 24 * u;
  const tagBefore = (x, y) => pill(T, 'Before', x, y, { h: lh, bg: 'rgba(15,23,42,.82)', color: '#fff' });
  const tagAfter = (x, y) => pill(T, 'After', x, y, { h: lh, bg: T.col.acc, color: T.col.onAcc });
  if (style === 'diag') {
    const a = r.x + r.w * 0.6, b = r.x + r.w * 0.4;
    const pb = new Path2D(); pb.moveTo(r.x, r.y); pb.lineTo(a, r.y); pb.lineTo(b, r.y + r.h); pb.lineTo(r.x, r.y + r.h); pb.closePath();
    const pa = new Path2D(); pa.moveTo(a, r.y); pa.lineTo(r.x + r.w, r.y); pa.lineTo(r.x + r.w, r.y + r.h); pa.lineTo(b, r.y + r.h); pa.closePath();
    photo(T, 'before', r, pb);
    photo(T, 'after', r, pa);
    ctx.strokeStyle = T.col.acc; ctx.lineWidth = seam * 1.2;
    ctx.beginPath(); ctx.moveTo(a, r.y - 5); ctx.lineTo(b, r.y + r.h + 5); ctx.stroke();
    tagBefore(r.x + lp, r.y + lp);
    tagAfter(r.x + r.w - lp - pill(T, 'After', 0, 0, { h: lh, measure: true }), r.y + r.h - lp - lh);
    return;
  }
  const stack = style === 'stack';
  const half = stack ? (r.h - seam) / 2 : (r.w - seam) / 2;
  const rb = stack ? { x: r.x, y: r.y, w: r.w, h: half } : { x: r.x, y: r.y, w: half, h: r.h };
  const ra = stack ? { x: r.x, y: r.y + half + seam, w: r.w, h: half } : { x: r.x + half + seam, y: r.y, w: half, h: r.h };
  photo(T, 'before', rb);
  photo(T, 'after', ra);
  ctx.fillStyle = T.col.acc;
  if (stack) ctx.fillRect(r.x, r.y + half, r.w, seam); else ctx.fillRect(r.x + half, r.y, seam, r.h);
  const cs = 76 * u, cx = stack ? r.x + r.w / 2 : r.x + half + seam / 2, cy = stack ? r.y + half + seam / 2 : r.y + r.h / 2;
  ctx.beginPath(); ctx.arc(cx, cy, cs / 2, 0, Math.PI * 2); ctx.fill();
  drawIcon(T, stack ? 'chevron-down' : 'chevron-right', T.col.onAcc, cx - cs * 0.3, cy - cs * 0.3, cs * 0.6);
  tagBefore(rb.x + lp, rb.y + lp);
  tagAfter(ra.x + lp, ra.y + lp);
}

function beforeAfterTemplate(style) {
  return (T) => {
    const { W, H, u, ctx } = T;
    ctx.fillStyle = T.col.pri; ctx.fillRect(0, 0, W, H);
    const pad = 60 * u;
    if (T.wide) {
      const pw = W * 0.56;
      beforeAfter(T, { x: 0, y: 0, w: pw, h: H }, style === 'diag' ? 'diag' : 'side');
      ctx.fillStyle = T.col.acc; ctx.fillRect(pw, 0, 10 * u, H);
      infoStack(T, { x: pw + pad * 0.8, y: pad * 0.75, w: W - pw - pad * 1.5, h: H - pad * 1.3 },
        { titleMax: 64 * u, descMax: 24 * u, labelSize: 18 * u, descLines: 3, badges: false, footH: 88 * u });
      return;
    }
    const ph = H * (T.tall ? 0.6 : T.portrait ? 0.6 : 0.58);
    beforeAfter(T, { x: 0, y: 0, w: W, h: ph }, style === 'diag' ? 'diag' : T.tall ? 'stack' : 'side');
    ctx.fillStyle = T.col.acc; ctx.fillRect(0, ph, W, 12 * u);
    infoStack(T, { x: pad, y: ph + pad * 0.85, w: W - pad * 2, h: H - ph - pad * 1.45 },
      { titleLines: T.tall ? 3 : 2, descLines: T.tall ? 5 : 3, titleMax: (T.tall ? 100 : 84) * u,
        badges: T.tall || T.portrait, descMax: (T.tall ? 38 : 30) * u });
  };
}

// ---------------------------------------------------------------- templates
function spotlight(T, o = {}) {
  const { W, H, u, ctx } = T;
  const pad = 60 * u;
  photo(T, T.imgs.after || !T.imgs.before ? 'after' : 'before', { x: 0, y: 0, w: W, h: H });
  if (T.wide) {
    const g = ctx.createLinearGradient(0, 0, W * 0.72, 0);
    g.addColorStop(0, rgba(T.col.pri, 0.97)); g.addColorStop(0.62, rgba(T.col.pri, 0.86)); g.addColorStop(1, rgba(T.col.pri, 0));
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    infoStack(T, { x: pad * 0.8, y: pad * 0.75, w: W * 0.5, h: H - pad * 1.3 },
      { on: T.col.onPri, titleMax: 66 * u, descMax: 24 * u, labelSize: 18 * u, descLines: 3, badges: false, footH: 86 * u });
    return;
  }
  const g = ctx.createLinearGradient(0, H * 0.3, 0, H);
  g.addColorStop(0, rgba(T.col.pri, 0)); g.addColorStop(0.45, rgba(T.col.pri, 0.82)); g.addColorStop(1, rgba(T.col.pri, 0.98));
  ctx.fillStyle = g; ctx.fillRect(0, H * 0.3, W, H * 0.7);
  const top = ctx.createLinearGradient(0, 0, 0, 220 * u);
  top.addColorStop(0, 'rgba(0,0,0,.35)'); top.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = top; ctx.fillRect(0, 0, W, 220 * u);
  logo(T, pad, pad * 0.8, 96 * u * T.ls, { maxW: W * 0.62 });
  if (T.imgs.before && T.imgs.after && o.inset !== false) {
    const s = W * 0.28, x = W - pad - s, y = pad * 0.8;
    ctx.fillStyle = '#ffffff';
    ctx.shadowColor = 'rgba(0,0,0,.35)'; ctx.shadowBlur = 30 * u;
    rr(ctx, x - 8 * u, y - 8 * u, s + 16 * u, s + 16 * u, 22 * u); ctx.fill();
    ctx.shadowColor = 'transparent'; ctx.shadowBlur = 0;
    photo(T, 'before', { x, y, w: s, h: s }, rrPath(x, y, s, s, 14 * u));
    pill(T, 'Before', x + 14 * u, y + s - 54 * u, { h: 40 * u, bg: 'rgba(15,23,42,.85)', color: '#fff' });
  }
  const boxH = H * (T.tall ? 0.42 : 0.46);
  infoStack(T, { x: pad, y: H - boxH - pad * 0.6, w: W - pad * 2, h: boxH },
    { on: T.col.onPri, titleLines: T.tall ? 3 : 2, descLines: T.tall ? 5 : 3, titleMax: (T.tall ? 110 : 90) * u, descMax: (T.tall ? 38 : 30) * u, badges: T.tall || T.portrait, ...o });
}

function showcase(T) {
  const { W, H, u, ctx } = T;
  const pad = 60 * u;
  ctx.fillStyle = T.col.pri; ctx.fillRect(0, 0, W, H);
  // subtle diagonal texture
  ctx.fillStyle = rgba(T.col.onPri, 0.04);
  for (let i = -H; i < W; i += 60 * u) { ctx.beginPath(); ctx.moveTo(i, 0); ctx.lineTo(i + 24 * u, 0); ctx.lineTo(i + 24 * u + H, H); ctx.lineTo(i + H, H); ctx.fill(); }
  const key = T.imgs.after || !T.imgs.before ? 'after' : 'before';
  const card = (x, y, w, h) => {
    const off = 22 * u;
    ctx.fillStyle = T.col.acc; rr(ctx, x + off, y + off, w, h, 28 * u); ctx.fill();
    photo(T, key, { x, y, w, h }, rrPath(x, y, w, h, 28 * u));
  };
  if (T.wide) {
    const cw = W * 0.46, ch = H - pad * 1.6;
    card(W - pad - cw - 22 * u, pad * 0.7, cw, ch);
    infoStack(T, { x: pad * 0.8, y: pad * 0.75, w: W - cw - pad * 2.6, h: H - pad * 1.3 },
      { titleMax: 62 * u, descMax: 24 * u, labelSize: 18 * u, descLines: 3, badges: false, footH: 86 * u });
    return;
  }
  const lh = 88 * u * T.ls;
  const head = 32 * u + lh;
  const lw = logo(T, pad, pad * 0.7, lh, { maxW: W * 0.55 });
  fitText(ctx, T.c.name || 'Your Company', { x: pad + (lw ? lw + 22 * u : 0), y: pad * 0.7, w: W - pad * 2 - lw - 22 * u, h: lh },
    { font: T.f, max: 44 * u, color: T.col.onPri, upper: T.f.upper, maxLines: 1, valign: 'center' });
  const ch = H * (T.tall ? 0.46 : T.portrait ? 0.45 : 0.4);
  const cy = pad * 0.7 + head;
  card(pad, cy, W - pad * 2 - 22 * u, ch);
  const y = cy + ch + 22 * u + pad * 0.7;
  infoStack(T, { x: pad, y, w: W - pad * 2, h: H - y - pad * 0.6 },
    { titleLines: T.tall ? 3 : 2, descLines: T.tall ? 5 : 3, titleMax: (T.tall ? 96 : 72) * u, badges: T.tall || T.portrait,
      descMax: (T.tall ? 36 : 28) * u, footH: T.tall ? 118 * u : 96 * u });
}

function review(T) {
  const { W, H, u, ctx } = T;
  const pad = 70 * u;
  photo(T, T.imgs.after || !T.imgs.before ? 'after' : 'before', { x: 0, y: 0, w: W, h: H });
  ctx.fillStyle = rgba(T.col.pri, 0.86); ctx.fillRect(0, 0, W, H);
  const footH = (T.wide ? 84 : 110) * u * footScale(T);
  const starS = (T.wide ? 40 : 56) * u;
  const text = T.p.review.text || 'They showed up on time, explained every step, and left the place spotless. The results are better than we imagined!';
  const quote = `“${text.replace(/^["“]|["”]$/g, '')}”`;
  const qFont = { family: 'Inter', weight: '600', line: 1.28 };
  const qOpts = { font: qFont, max: (T.wide ? 44 : T.tall ? 64 : 56) * u, min: 22 * u, color: T.col.onPri, align: 'center', maxLines: 9 };
  const areaTop = (T.wide ? 0.6 : 1) * pad, areaBottom = H - footH - pad * 1.3;
  const nameH = 44 * u + ([T.p.title, T.p.location].some(Boolean) ? 40 * u : 0);
  const gap = 34 * u;
  const qMaxH = areaBottom - areaTop - starS - nameH - gap * 2;
  const qDry = fitText(ctx, quote, { x: pad, y: 0, w: W - pad * 2, h: qMaxH }, { ...qOpts, dry: true });
  const blockH = starS + gap + qDry.height + gap + nameH;
  const top = areaTop + Math.max(0, (areaBottom - areaTop - blockH) / 2);
  for (let i = 0; i < 5; i++) drawIcon(T, 'star-fill', T.col.acc2, W / 2 - starS * 2.75 + i * starS * 1.1, top, starS);
  const q = fitText(ctx, quote, { x: pad, y: top + starS + gap, w: W - pad * 2, h: qMaxH }, qOpts);
  const ny = q.bottom + gap;
  fitText(ctx, T.p.review.name ? `— ${T.p.review.name}` : '— Happy Customer', { x: pad, y: ny, w: W - pad * 2, h: 40 * u },
    { font: { family: 'Inter', weight: '800', line: 1.1 }, max: 32 * u, color: T.col.acc2, align: 'center', maxLines: 1 });
  const sub = [T.p.title, T.p.location].filter(Boolean).join(' · ');
  if (sub) fitText(ctx, sub, { x: pad, y: ny + 46 * u, w: W - pad * 2, h: 34 * u },
    { font: { family: 'Inter', weight: '400', line: 1.1 }, max: 26 * u, color: rgba(T.col.onPri, 0.75), align: 'center', maxLines: 1 });
  ctx.fillStyle = rgba(T.col.onPri, 0.16); ctx.fillRect(pad, H - footH - pad * 0.6 - 14 * u, W - pad * 2, 2 * u);
  brandFooter(T, pad, H - footH - pad * 0.5, W - pad * 2, footH, { on: T.col.onPri });
}

function offer(T) {
  const { W, H, u, ctx } = T;
  const pad = 60 * u;
  ctx.fillStyle = T.col.pri; ctx.fillRect(0, 0, W, H);
  const o = T.p.offer || {};
  const head = o.headline || 'Now Booking';
  const details = o.details || T.p.description || `Call today to schedule your ${(tradeById(T.c.trade).label || '').toLowerCase()} project.`;
  const cta = [o.cta || 'Call today', T.c.phone].filter(Boolean).join(' · ');
  let panel;
  if (T.wide) {
    const pw = W * 0.44;
    const path = new Path2D(); path.moveTo(W - pw, 0); path.lineTo(W, 0); path.lineTo(W, H); path.lineTo(W - pw - 90 * u, H); path.closePath();
    photo(T, T.imgs.after || !T.imgs.before ? 'after' : 'before', { x: W - pw - 90 * u, y: 0, w: pw + 90 * u, h: H }, path);
    panel = { x: pad * 0.8, y: pad * 0.7, w: W - pw - pad * 2.4, h: H - pad * 1.4 };
  } else {
    const ph = H * (T.tall ? 0.46 : 0.42);
    const path = new Path2D(); path.moveTo(0, 0); path.lineTo(W, 0); path.lineTo(W, ph - 90 * u); path.lineTo(0, ph); path.closePath();
    photo(T, T.imgs.after || !T.imgs.before ? 'after' : 'before', { x: 0, y: 0, w: W, h: ph }, path);
    ctx.strokeStyle = T.col.acc; ctx.lineWidth = 12 * u;
    ctx.beginPath(); ctx.moveTo(-5, ph + 2 * u); ctx.lineTo(W + 5, ph - 92 * u); ctx.stroke();
    logo(T, pad, pad * 0.7, 92 * u * T.ls, { maxW: W * 0.62 });
    panel = { x: pad, y: ph + 30 * u, w: W - pad * 2, h: H - ph - 30 * u - pad * 0.6 };
  }
  const { x, w } = panel;
  let y = panel.y;
  const sub = T.c.serviceArea ? `Serving ${T.c.serviceArea}` : (T.c.name || 'Special offer');
  label(T, sub, x, y + 14 * u, (T.wide ? 18 : 22) * u, T.col.acc2);
  y += 44 * u;
  const hasQr = T.p.show.qr && qrUrl(T);
  const ctaH = (T.wide ? 64 : 86) * u;
  const badgeH = !T.wide && T.p.show.badges && badgeItems(T).length ? 44 * u : 0;
  const bottom = panel.y + panel.h;
  const ctaY = bottom - ctaH - (badgeH ? badgeH + 26 * u : 0);
  const t = fitText(ctx, head, { x, y, w, h: (ctaY - y) * 0.52 },
    { font: T.f, max: (T.wide ? 84 : T.tall ? 150 : 124) * u, min: 44 * u, color: T.col.onPri, upper: T.f.upper, maxLines: 3 });
  const qSize = 170 * u * T.qs;
  fitText(ctx, details, { x, y: t.bottom + 18 * u, w: hasQr ? w - qSize - 30 * u : w, h: ctaY - t.bottom - 44 * u },
    { font: BODY, max: (T.wide ? 26 : 34) * u, min: 20 * u, color: rgba(T.col.onPri, 0.86), maxLines: 4 });
  if (hasQr) qr(T, x + w, Math.max(t.bottom + 10 * u, ctaY - qSize - 20 * u), qSize, { align: 'right' });
  ctx.fillStyle = T.col.acc;
  const ctaW = Math.min(w, 760 * u);
  rr(ctx, x, ctaY, ctaW, ctaH, ctaH / 2); ctx.fill();
  drawIcon(T, 'phone', T.col.onAcc, x + ctaH * 0.36, ctaY + ctaH * 0.27, ctaH * 0.46);
  fitText(ctx, cta, { x: x + ctaH * 1.0, y: ctaY, w: ctaW - ctaH * 1.3, h: ctaH },
    { font: { family: 'Inter', weight: '800', line: 1 }, max: ctaH * 0.4, min: 16 * u, color: T.col.onAcc, maxLines: 1, valign: 'center' });
  if (badgeH) badges(T, x, bottom - badgeH, w, { h: badgeH, rows: 1 });
}

function carousel(T, page) {
  const { W, H, u, ctx } = T;
  const pad = 60 * u;
  if (page === 0) {
    spotlight(T, { inset: false });
    pill(T, 'Swipe', W - pad, pad * 0.8 + 24 * u, { h: 48 * u, bg: T.col.acc, color: T.col.onAcc, icon: 'chevron-right', align: 'right' });
    return;
  }
  const extras = T.p.extras || [];
  if (page >= 3 && page < 3 + extras.length) {
    // Extra job photos: one full-bleed slide each, with its caption and the logo.
    const x = extras[page - 3];
    photo(T, 'x:' + x.key, { x: 0, y: 0, w: W, h: H });
    const g = ctx.createLinearGradient(0, H * 0.6, 0, H);
    g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(0,0,0,.6)');
    ctx.fillStyle = g; ctx.fillRect(0, H * 0.6, W, H * 0.4);
    const lh = (T.wide ? 64 : 88) * u * T.ls;
    const lw = logo(T, W - pad, H - pad - lh, lh, { align: 'right', maxW: W * 0.4 });
    if (x.caption) {
      fitText(ctx, x.caption, { x: pad, y: H - pad - (T.wide ? 140 : 200) * u, w: W - pad * 2 - (lw ? lw + 30 * u : 0), h: (T.wide ? 140 : 200) * u },
        { font: { family: 'Inter', weight: '800', line: 1.15 }, max: (T.wide ? 40 : 52) * u, min: 26 * u, color: '#ffffff', valign: 'bottom', maxLines: 3, shadow: true });
    }
    return;
  }
  if (page === 1 || page === 2) {
    const key = page === 1 ? 'before' : 'after';
    photo(T, key, { x: 0, y: 0, w: W, h: H });
    const g = ctx.createLinearGradient(0, H * 0.65, 0, H);
    g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(0,0,0,.55)');
    ctx.fillStyle = g; ctx.fillRect(0, H * 0.65, W, H * 0.35);
    const h = (T.wide ? 64 : 88) * u;
    pill(T, key === 'before' ? 'Before' : 'After', pad, H - pad - h,
      key === 'before' ? { h, bg: 'rgba(15,23,42,.85)', color: '#fff' } : { h, bg: T.col.acc, color: T.col.onAcc });
    const lh = h * T.ls;
    logo(T, W - pad, H - pad - lh, lh, { align: 'right', maxW: W * 0.5 });
    return;
  }
  ctx.fillStyle = T.col.pri; ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = T.col.acc; ctx.fillRect(0, 0, W, 14 * u);
  if (T.wide) {
    infoStack(T, { x: pad, y: pad * 0.8, w: W - pad * 2, h: H - pad * 1.4 },
      { titleMax: 60 * u, descMax: 26 * u, labelSize: 18 * u, descLines: 4, footH: 90 * u, badges: false });
    return;
  }
  infoStack(T, { x: pad, y: pad * 1.2, w: W - pad * 2, h: H - pad * 1.8 },
    { titleLines: 3, descLines: T.tall ? 12 : 8, titleMax: (T.tall ? 130 : 110) * u, descMax: (T.tall ? 46 : 40) * u, footH: 130 * u, badgeH: 50 * u });
}

// ---------------------------------------------------------------- Rainier Electric house style
// Branded header (logo wordmark | two-line title), photo panels, hazard tags, risk/solution lists
// and a footer of brand promises with a script slogan — modelled on Rainier's own Spotlight posts.
const RS_HEAD = { family: 'Barlow Condensed', weight: '800', style: 'italic', line: 0.94, track: 0.4 };
const RS_SEMI = { family: 'Barlow Condensed', weight: '600', style: 'italic', line: 1.0, track: 1 };
const SCRIPT = { family: 'Kaushan Script', weight: '400', line: 1.08, track: 0 };
const RS_RED = '#d7262e', RS_GREEN = '#22a447', RS_INK = '#0b1b3a';
const RS_PILLARS = ['Residential & Commercial', 'Safe & Code Compliant', 'Reliable Service', 'Powering What Matters'];

// Every photo slot in display order: before, after, then the extra photos.
export function photoKeys(p) {
  return ['before', 'after', ...(p.extras || []).map((x) => 'x:' + x.key)]
    .filter((k) => (k.startsWith('x:') ? true : !!(p.photos && p.photos[k])));
}
const markFor = (T, key) => (T.p.marks && T.p.marks[key]) || {};
const listOf = (v) => (Array.isArray(v) ? v : String(v || '').split('\n')).map((s) => String(s).trim()).filter(Boolean);

// Largest size (≤ max) at which every string fits in width w on one line.
function fitSize(ctx, texts, w, font, max, min) {
  let size = max;
  for (;;) {
    setFont(ctx, size, font);
    if (texts.every((t) => ctx.measureText(t).width <= w) || size <= min) return size;
    size = Math.max(min, Math.floor(size * 0.95));
  }
}
function textAt(ctx, text, x, y, size, font, color, align = 'left', maxW = 0) {
  setFont(ctx, size, font);
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.fillText(maxW ? ellipsize(ctx, text, maxW) : text, x, y);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
}

// "Hazard Spotlight" -> ["HAZARD", "SPOTLIGHT"]; the last word goes on the accent line.
function titleLines(text) {
  const words = String(text || '').trim().toUpperCase().split(/\s+/).filter(Boolean);
  if (words.length < 2) return [words[0] || '', ''];
  const last = words.pop();
  return [words.join(' '), last];
}

function roundedImage(T, img, x, y, w, h, r) {
  const { ctx } = T;
  ctx.save();
  rr(ctx, x, y, w, h, r); ctx.clip();
  ctx.drawImage(img, x, y, w, h);
  ctx.restore();
}

// Logo + company name set as a wordmark: first word big, the rest small and spaced in the accent color.
function rsWordmark(T, x, y, w, h) {
  const { ctx, u } = T;
  let lw = 0;
  const img = T.p.show.logo ? T.imgs.logo : null;
  if (img) {
    const s = Math.min(h * 1.06, h * 0.86 * T.ls);
    const iw = s * Math.min(2.6, img.naturalWidth / img.naturalHeight);
    roundedImage(T, img, x, y + (h - s) / 2, iw, s, s * 0.16);
    lw = iw + 16 * u;
  }
  const words = String(T.c.name || 'Your Company').trim().split(/\s+/);
  const big = words[0].toUpperCase(), small = words.slice(1).join(' ').toUpperCase();
  const avail = w - lw;
  if (avail < 110 * u) return;
  const bigSize = fitSize(ctx, [big], avail, RS_HEAD, h * (small ? 0.66 : 0.9), h * 0.3);
  setFont(ctx, bigSize, RS_HEAD);
  const bw = ctx.measureText(big).width;
  const cy = y + h / 2;
  if (!small) { textAt(ctx, big, x + lw, cy, bigSize, RS_HEAD, '#ffffff'); return; }
  textAt(ctx, big, x + lw, cy - h * 0.14, bigSize, RS_HEAD, '#ffffff');
  const sf = { ...RS_SEMI, track: 9 };
  const smallSize = fitSize(ctx, [small], Math.max(bw, avail * 0.5), sf, h * 0.24, h * 0.12);
  textAt(ctx, small, x + lw + bigSize * 0.08, cy + h * 0.3, smallSize, sf, T.col.acc2);
}

// Header band: wordmark | divider | two-line title (+ optional kicker, warning icon or corner tag).
function rsHeader(T, h, o = {}) {
  const { ctx, W, u } = T;
  const g = ctx.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, mix(T.col.pri, '#ffffff', 0.07)); g.addColorStop(1, mix(T.col.pri, '#000000', 0.1));
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, h);
  const pad = (T.wide ? 26 : 36) * u;
  const split = T.wide ? 0.4 : 0.47;
  rsWordmark(T, pad, h * 0.15, W * split - pad * 1.5, h * 0.7);
  ctx.fillStyle = rgba('#ffffff', 0.85);
  ctx.fillRect(W * split, h * 0.17, 3 * u, h * 0.66);
  let tx = W * split + 28 * u, right = W - pad;
  if (o.corner && !T.wide) {
    // Yellow tag hanging in the top-right corner.
    const words = o.corner.toUpperCase().split(/\s+/).filter(Boolean);
    const rows = words.length <= 4 ? words : [words.slice(0, Math.ceil(words.length / 2)).join(' '), words.slice(Math.ceil(words.length / 2)).join(' ')];
    const cw = W * 0.2, ch = h * 0.86;
    ctx.fillStyle = T.col.acc;
    ctx.beginPath(); ctx.moveTo(W - cw - 14 * u, 0); ctx.lineTo(W, 0); ctx.lineTo(W, ch); ctx.lineTo(W - cw, ch); ctx.closePath(); ctx.fill();
    const fs = fitSize(ctx, rows, cw - 36 * u, RS_SEMI, h * 0.2, 10 * u);
    rows.forEach((r, i) => textAt(ctx, r, W - cw / 2 - 2 * u, ch / 2 + (i - (rows.length - 1) / 2) * fs * 1.08, fs, RS_SEMI, T.col.onAcc, 'center'));
    right = W - cw - 26 * u;
  }
  if (o.icon) {
    const s = h * 0.5;
    drawIcon(T, o.icon, T.col.acc, right - s, (h - s) / 2 - (o.kicker ? h * 0.08 : 0), s);
    right -= s + 14 * u;
  }
  const [l1, l2] = titleLines(o.title);
  const lineArea = h * (o.kicker ? 0.64 : 0.8);
  const size = fitSize(ctx, [l1, l2].filter(Boolean), right - tx, RS_HEAD, lineArea * (l2 ? 0.52 : 0.9), 14 * u);
  const top = (h - lineArea - (o.kicker ? h * 0.2 : 0)) / 2 + (o.kicker ? 0 : 0);
  if (l2) {
    textAt(ctx, l1, tx, top + lineArea * 0.27, size, RS_HEAD, '#ffffff');
    textAt(ctx, l2, tx, top + lineArea * 0.76, size, RS_HEAD, T.col.acc2);
  } else textAt(ctx, l1, tx, top + lineArea / 2, size, RS_HEAD, '#ffffff');
  if (o.kicker) {
    const kf = { family: 'Inter', weight: '600', track: 6 };
    const ks = fitSize(ctx, [o.kicker.toUpperCase()], W - pad - tx, kf, h * 0.11, 8 * u);
    textAt(ctx, o.kicker.toUpperCase(), tx, top + lineArea + h * 0.1, ks, kf, '#ffffff');
  }
  ctx.fillStyle = T.col.acc;
  ctx.fillRect(0, h - 5 * u, W, 5 * u);
}

function pillarIcon(text) {
  const t = text.toLowerCase();
  if (/resident|commercial|home|house/.test(t)) return 'house';
  if (/safe|code|complian/.test(t)) return 'handshake';
  if (/reliab|insur|licens|trust|guarant/.test(t)) return 'shield-check';
  if (/power|matter|schedul|on.?time|24/.test(t)) return 'calendar-check';
  if (/star|rated|review/.test(t)) return 'star';
  return 'zap';
}

// Footer band: brand promises with icons, a script slogan, and an optional phone/website strip.
function rsFooterHeight(T) {
  const { H, W } = T;
  const row = T.wide ? H * 0.16 : Math.min(W * 0.15, H * (T.tall ? 0.09 : T.portrait ? 0.11 : 0.13));
  const contactH = T.p.show.contact && contactParts(T).length ? row * 0.36 : 0;
  return { row, contactH, h: row + contactH };
}
function rsFooter(T) {
  const { ctx, W, H, u } = T;
  const { row, contactH, h } = rsFooterHeight(T);
  const y = H - h;
  ctx.fillStyle = mix(T.col.pri, '#000000', 0.16); ctx.fillRect(0, y, W, h);
  ctx.fillStyle = T.col.acc; ctx.fillRect(0, y, W, 4 * u);
  const pillars = (T.c.pillars && T.c.pillars.length ? T.c.pillars : RS_PILLARS).filter(Boolean).slice(0, 4);
  const slogan = T.c.slogan ?? 'Powering What Matters'; // undefined on brands made before this setting existed
  const cells = pillars.map((t) => ({ t, icon: pillarIcon(t) }));
  if (slogan) cells.push({ slogan });
  const pad = 20 * u, cw = (W - pad * 2) / Math.max(1, cells.length);
  const lf = { family: 'Inter', weight: '800', line: 1.12, track: 0.5 };
  const labelSize = Math.min(row * 0.15, 21 * u);
  cells.forEach((c, i) => {
    const x = pad + i * cw;
    if (i) { ctx.fillStyle = rgba(T.col.acc, 0.85); ctx.fillRect(x - 1 * u, y + row * 0.2, 2 * u, row * 0.62); }
    if (c.slogan) {
      const words = c.slogan.split(/\s+/).filter(Boolean);
      const lines = words.length > 1 ? [words[0], words.slice(1).join(' ')] : words;
      const fs = fitSize(ctx, lines, cw - 30 * u, SCRIPT, row * (lines.length > 1 ? 0.27 : 0.36), 10 * u);
      const top = y + row * 0.5 - (lines.length * fs * 1.0) / 2 - 2 * u;
      lines.forEach((l, j) => textAt(ctx, l, x + cw / 2 + (lines.length > 1 ? (j ? fs * 0.25 : -fs * 0.45) : 0), top + fs * 0.5 + j * fs * 1.0, fs, SCRIPT, '#ffffff', 'center'));
      ctx.strokeStyle = T.col.acc; ctx.lineWidth = 4 * u; ctx.lineCap = 'round';
      const sy = top + lines.length * fs + 4 * u;
      ctx.beginPath(); ctx.moveTo(x + cw * 0.2, sy + 6 * u); ctx.quadraticCurveTo(x + cw * 0.55, sy - 4 * u, x + cw * 0.86, sy - 2 * u); ctx.stroke();
      return;
    }
    const s = row * 0.3;
    drawIcon(T, c.icon, T.col.acc, x + cw / 2 - s / 2, y + row * 0.14, s);
    fitText(ctx, c.t.toUpperCase(), { x: x + 8 * u, y: y + row * 0.5, w: cw - 16 * u, h: row * 0.42 },
      { font: lf, max: labelSize, min: 9 * u, color: '#ffffff', align: 'center', maxLines: 2, valign: 'center' });
  });
  if (contactH) {
    ctx.fillStyle = mix(T.col.pri, '#000000', 0.38); ctx.fillRect(0, y + row, W, contactH);
    contact(T, pad, y + row + contactH * 0.18, W - pad * 2, { size: contactH * 0.48, align: 'center', color: '#ffffff', iconColor: T.col.acc });
  }
  return y;
}

// Skewed section bar ("THE RISKS").
function rsBar(T, x, y, w, h, text, color) {
  const { ctx } = T;
  const sk = h * 0.28;
  ctx.fillStyle = color;
  ctx.beginPath(); ctx.moveTo(x + sk, y); ctx.lineTo(x + w, y); ctx.lineTo(x + w - sk, y + h); ctx.lineTo(x, y + h); ctx.closePath(); ctx.fill();
  const size = fitSize(ctx, [text.toUpperCase()], w - sk * 2 - h * 0.4, RS_HEAD, h * 0.74, h * 0.4);
  textAt(ctx, text.toUpperCase(), x + sk + h * 0.25, y + h * 0.53, size, RS_HEAD, '#ffffff');
}

// Round bullet marker: red "!" or green check.
function marker(T, cx, cy, r, kind) {
  const { ctx } = T;
  ctx.fillStyle = kind === 'check' ? RS_GREEN : RS_RED;
  ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = '#ffffff'; ctx.fillStyle = '#ffffff'; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  if (kind === 'check') {
    ctx.lineWidth = r * 0.3;
    ctx.beginPath(); ctx.moveTo(cx - r * 0.42, cy + r * 0.02); ctx.lineTo(cx - r * 0.1, cy + r * 0.34); ctx.lineTo(cx + r * 0.45, cy - r * 0.32); ctx.stroke();
  } else if (kind === 'x') {
    ctx.lineWidth = r * 0.3;
    ctx.beginPath(); ctx.moveTo(cx - r * 0.36, cy - r * 0.36); ctx.lineTo(cx + r * 0.36, cy + r * 0.36);
    ctx.moveTo(cx + r * 0.36, cy - r * 0.36); ctx.lineTo(cx - r * 0.36, cy + r * 0.36); ctx.stroke();
  } else {
    ctx.lineWidth = r * 0.28;
    ctx.beginPath(); ctx.moveTo(cx, cy - r * 0.5); ctx.lineTo(cx, cy + r * 0.12); ctx.stroke();
    ctx.beginPath(); ctx.arc(cx, cy + r * 0.48, r * 0.15, 0, Math.PI * 2); ctx.fill();
  }
}

// Bullet list that shrinks to fit its box; returns the height used.
function rsBullets(T, items, box, o = {}) {
  const { ctx } = T;
  items = listOf(items);
  if (!items.length || box.h <= 0) return 0;
  const font = { family: 'Inter', weight: o.weight || '600', line: 1.2 };
  let size = o.max, lh, gap, indent, layout;
  for (;;) {
    setFont(ctx, size, font);
    lh = size * 1.2; gap = size * 0.5; indent = size * 1.8;
    layout = items.map((t) => wrap(ctx, t, box.w - indent).lines.slice(0, o.maxLines || 3));
    const total = layout.reduce((s, l) => s + l.length * lh, 0) + gap * (items.length - 1);
    if (total <= box.h || size <= o.min) break;
    size = Math.max(o.min, Math.floor(size * 0.93));
  }
  if (o.dry) return size;
  let y = box.y;
  ctx.textBaseline = 'middle';
  for (const lines of layout) {
    if (y + lh > box.y + box.h + 1) break;
    marker(T, box.x + size * 0.62, y + lh / 2, size * 0.62, o.kind);
    setFont(ctx, size, font);
    ctx.fillStyle = o.color || '#ffffff';
    lines.forEach((l, i) => { if (y + (i + 1) * lh <= box.y + box.h + 1) ctx.fillText(ellipsize(ctx, l, box.w - indent), box.x + indent, y + i * lh + lh / 2); });
    y += lines.length * lh + gap;
  }
  ctx.textBaseline = 'alphabetic';
  return y - gap - box.y;
}

// Tag on a photo: red box with a white X badge ("OPEN SPLICE") or a plain label ("REAL PHOTO").
function rsTag(T, x, y, h, text, o = {}) {
  const { ctx } = T;
  const str = String(text).toUpperCase();
  const mark = o.mark ? h * 0.92 : 0;
  const padX = h * 0.28;
  const avail = (o.maxW || 1e9) - padX * 2 - (mark ? mark * 0.75 : 0);
  const size = fitSize(ctx, [str], avail, RS_HEAD, h * 0.66, h * 0.34);
  setFont(ctx, size, RS_HEAD);
  const tw = Math.min(ctx.measureText(str).width, avail);
  const bx = x + (mark ? mark * 0.5 : 0);
  const w = padX * 2 + tw + (mark ? mark * 0.3 : 0);
  ctx.fillStyle = o.bg || RS_RED;
  ctx.fillRect(bx, y, w, h);
  if (mark) {
    ctx.fillStyle = '#ffffff';
    ctx.beginPath(); ctx.arc(x + mark / 2, y + h / 2, mark / 2, 0, Math.PI * 2); ctx.fill();
    marker(T, x + mark / 2, y + h / 2, mark * 0.4, 'x');
  }
  textAt(ctx, str, bx + padX + (mark ? mark * 0.3 : 0), y + h * 0.54, size, RS_HEAD, '#ffffff', 'left', avail);
  return bx + w - x;
}

// Box with heavy italic centered text (yellow call-to-action or red warning).
function rsCallout(T, x, y, w, h, text, bg, color) {
  const { ctx } = T;
  ctx.fillStyle = bg; ctx.fillRect(x, y, w, h);
  fitText(ctx, String(text).toUpperCase(), { x: x + h * 0.25, y: y + h * 0.08, w: w - h * 0.5, h: h * 0.84 },
    { font: RS_HEAD, max: h * 0.4, min: h * 0.2, color, align: 'center', valign: 'center', maxLines: 2 });
}

// Photo with a thin frame line, used by the hazard grids.
function rsPhoto(T, key, r) {
  photo(T, key, r);
  T.ctx.strokeStyle = rgba('#ffffff', 0.9); T.ctx.lineWidth = 3 * T.u;
  T.ctx.strokeRect(r.x + 1.5 * T.u, r.y + 1.5 * T.u, r.w - 3 * T.u, r.h - 3 * T.u);
}

// Title (white) + subtitle (accent) + description + script sign-off, flowing top-down in a box.
function rsText(T, box, o = {}) {
  const { ctx, u } = T;
  let y = box.y;
  const bottom = box.y + box.h;
  const title = T.p.title || 'Your Project Title';
  const t = fitText(ctx, title.toUpperCase(), { x: box.x, y, w: box.w, h: Math.min(box.h * 0.38, (o.titleMax || 84 * u) * 2 * RS_HEAD.line) },
    { font: RS_HEAD, max: o.titleMax || 84 * u, min: 30 * u, color: '#ffffff', maxLines: 2 });
  y = t.bottom + 4 * u;
  if (T.p.subtitle) {
    const s = fitText(ctx, T.p.subtitle.toUpperCase(), { x: box.x, y, w: box.w, h: Math.min(box.h * 0.24, t.size * 0.78 * 2 * RS_HEAD.line) },
      { font: RS_HEAD, max: t.size * 0.78, min: 24 * u, color: T.col.acc2, maxLines: 2 });
    y = s.bottom;
  }
  y += 14 * u;
  const sign = T.p.signoff;
  const signH = sign ? Math.min(box.h * 0.2, (o.signMax || 50 * u) * 1.5) : 0;
  if (T.p.description && bottom - signH - y > 26 * u) {
    const d = fitText(ctx, T.p.description, { x: box.x, y, w: box.w, h: bottom - signH - y - 8 * u },
      { font: BODY, max: o.descMax || 29 * u, min: 18 * u, color: rgba('#ffffff', 0.92), maxLines: o.descLines || 5 });
    y = d.bottom + 10 * u;
  }
  if (sign) {
    const sy = Math.min(y, bottom - signH);
    const sz = fitSize(ctx, [sign], box.w * 0.96, SCRIPT, o.signMax || 50 * u, 20 * u);
    textAt(ctx, sign, box.x, sy + sz * 0.62, sz, SCRIPT, T.col.acc2);
    setFont(ctx, sz, SCRIPT);
    const sw = Math.min(box.w, ctx.measureText(sign).width);
    ctx.strokeStyle = T.col.acc; ctx.lineWidth = 4 * u; ctx.lineCap = 'round';
    const ly = sy + sz * 1.22;
    ctx.beginPath(); ctx.moveTo(box.x + sw * 0.05, ly + 4 * u); ctx.quadraticCurveTo(box.x + sw * 0.5, ly - 6 * u, box.x + sw * 1.02, ly - 3 * u); ctx.stroke();
  }
}

// Page shell shared by all Rainier templates. Returns the body area between header and footer.
function rsFrame(T, o) {
  const { W, H } = T;
  T.phLabel = () => 'Add photo';
  T.ctx.fillStyle = T.col.pri; T.ctx.fillRect(0, 0, W, H);
  const headH = T.wide ? H * 0.19 : Math.min(W * 0.17, H * (T.tall ? 0.1 : T.portrait ? 0.125 : 0.15));
  const footY = rsFooter(T);
  rsHeader(T, headH, o);
  return { top: headH, bottom: footY };
}

// Photo panel: 1–3 photos in a row, each with an optional tag on top and a caption strip underneath.
function rsPhotoRow(T, keys, r, o = {}) {
  const { ctx, u } = T;
  const gap = 8 * u, n = Math.max(1, keys.length);
  const cw = (r.w - gap * (n - 1)) / n;
  const caps = o.captions && keys.some((k) => markFor(T, k).caption);
  const capH = caps ? Math.min(r.h * 0.3, (T.wide ? 70 : 104) * u) : 0;
  (keys.length ? keys : ['after']).forEach((k, i) => {
    const x = r.x + i * (cw + gap);
    rsPhoto(T, k, { x, y: r.y, w: cw, h: r.h - capH });
    const m = markFor(T, k);
    const tagH = Math.min((T.wide ? 34 : 50) * u, cw * 0.11);
    const label = m.label || o.defaultLabel;
    if (label) rsTag(T, x + 12 * u, r.y + 12 * u, tagH, label, { mark: o.mark, maxW: cw - 24 * u });
    if (capH) {
      ctx.fillStyle = rgba('#000000', 0.82); ctx.fillRect(x, r.y + r.h - capH, cw, capH);
      if (m.caption) fitText(ctx, m.caption, { x: x + 14 * u, y: r.y + r.h - capH + 8 * u, w: cw - 28 * u, h: capH - 16 * u },
        { font: { family: 'Inter', weight: '600', line: 1.2 }, max: (n > 2 ? 22 : 26) * u, min: 12 * u, color: '#ffffff', maxLines: 3, valign: 'center' });
    }
  });
}

function rsHazard(T) {
  const { W, u, ctx } = T;
  const p = T.p;
  const { top, bottom } = rsFrame(T, { title: p.headline || 'Hazard Spotlight', kicker: p.kicker || 'See it. Know it. Stay safe.', icon: 'triangle-alert' });
  const keys = photoKeys(p).slice(0, 3);
  const risks = listOf(p.risks), fixes = listOf(p.solutions);
  const callout = p.callout || 'If you see these issues, call a qualified electrician.';
  const pad = 26 * u;
  if (T.wide) {
    const pw = W * 0.56;
    rsPhotoRow(T, keys, { x: 0, y: top, w: pw, h: bottom - top }, { mark: true, captions: true });
    const x = pw + pad, w = W - x - pad;
    let y = top + 14 * u;
    const barH = 34 * u, cH = 52 * u;
    const avail = bottom - y - cH - 22 * u;
    const half = (avail - barH * 2 - 30 * u) / 2;
    if (risks.length) { rsBar(T, x, y, w * 0.8, barH, 'The risks', RS_RED); y += barH + 10 * u; y += rsBullets(T, risks, { x, y, w, h: fixes.length ? half : half * 2 }, { max: 18 * u, min: 10 * u }) + 16 * u; }
    if (fixes.length) { rsBar(T, x, y, w * 0.8, barH, 'The solution', RS_GREEN); y += barH + 10 * u; rsBullets(T, fixes, { x, y, w, h: bottom - cH - 20 * u - y }, { max: 18 * u, min: 10 * u, kind: 'check' }); }
    rsCallout(T, x, bottom - cH - 12 * u, w, cH, callout, T.col.acc, RS_INK);
    return;
  }
  const bodyH = bottom - top;
  const ph = bodyH * (T.tall ? 0.5 : 0.5);
  rsPhotoRow(T, keys, { x: 0, y: top, w: W, h: ph }, { mark: true, captions: true });
  ctx.fillStyle = T.col.acc; ctx.fillRect(0, top + ph, W, 4 * u);
  const y0 = top + ph + 26 * u, y1 = bottom - 22 * u;
  const barH = (T.tall ? 62 : 54) * u;
  const cH = (T.tall ? 104 : 84) * u;
  const both = risks.length && fixes.length;
  const colW = both ? (W - pad * 3) / 2 : W - pad * 2;
  const by = y0 + barH + 18 * u;
  const rBox = { x: pad, y: by, w: colW, h: (both ? y1 : y1 - cH - 18 * u) - by };
  const fBox = { x: both ? pad * 2 + colW : pad, y: by, w: colW, h: y1 - cH - 18 * u - by };
  // Both lists share one text size so the columns read as a pair.
  const bMax = Math.min((T.tall ? 32 : 25) * u,
    risks.length ? rsBullets(T, risks, rBox, { max: (T.tall ? 32 : 25) * u, min: 13 * u, dry: true }) : 1e9,
    fixes.length ? rsBullets(T, fixes, fBox, { max: (T.tall ? 32 : 25) * u, min: 13 * u, dry: true }) : 1e9);
  let cx = pad;
  if (risks.length) {
    rsBar(T, cx, y0, colW * 0.82, barH, 'The risks', RS_RED);
    rsBullets(T, risks, rBox, { max: bMax, min: 13 * u });
    if (both) { ctx.fillStyle = rgba('#ffffff', 0.5); ctx.fillRect(pad * 1.5 + colW - 1 * u, y0, 2 * u, y1 - y0); cx += colW + pad; }
  }
  if (fixes.length) {
    rsBar(T, cx, y0, colW * 0.82, barH, 'The solution', RS_GREEN);
    rsBullets(T, fixes, fBox, { max: bMax, min: 13 * u, kind: 'check' });
  }
  rsCallout(T, both || fixes.length ? cx : pad, y1 - cH, colW, cH, callout, T.col.acc, RS_INK);
}

function rsWatch(T) {
  const { W, u, ctx } = T;
  const p = T.p;
  const { top, bottom } = rsFrame(T, { title: p.headline || 'Hazard Spotlight', kicker: p.kicker || 'See it. Know it. Stay safe.', icon: 'triangle-alert' });
  const keys = photoKeys(p).slice(0, 2);
  const risks = listOf(p.risks);
  const callout = p.callout || 'If you see this, have it inspected by a qualified electrician.';
  const pad = 30 * u;
  const head1 = (p.title || 'Watch out').toUpperCase(), head2 = (p.subtitle || 'If you see this').toUpperCase();
  const left = (box) => {
    const s = fitSize(ctx, [head1, head2], box.w, RS_HEAD, Math.min(box.h * 0.2, 96 * u), 26 * u);
    textAt(ctx, head1, box.x, box.y + s * 0.5, s, RS_HEAD, T.col.acc2, 'left', box.w);
    textAt(ctx, head2, box.x, box.y + s * 1.42, s, RS_HEAD, '#ffffff', 'left', box.w);
    const dy = box.y + s * 2.05;
    if (p.description) fitText(ctx, p.description, { x: box.x, y: dy, w: box.w, h: box.y + box.h - dy },
      { font: BODY, max: (T.tall ? 32 : 25) * u, min: 14 * u, color: rgba('#ffffff', 0.94), maxLines: 8 });
  };
  const right = (box) => {
    const hs = Math.min(40 * u, box.h * 0.12);
    textAt(ctx, 'POTENTIAL RISKS:', box.x, box.y + hs * 0.5, hs, RS_HEAD, T.col.acc2);
    const cH = Math.min((T.tall ? 110 : 88) * u, box.h * 0.3);
    rsBullets(T, risks, { x: box.x, y: box.y + hs * 1.4, w: box.w, h: box.h - hs * 1.4 - cH - 16 * u }, { max: (T.tall ? 30 : 23) * u, min: 12 * u, weight: '400' });
    rsCallout(T, box.x, box.y + box.h - cH, box.w, cH, callout, RS_RED, '#ffffff');
  };
  if (T.wide) {
    const pw = W * 0.5;
    rsPhotoRow(T, keys, { x: 0, y: top, w: pw, h: bottom - top }, { defaultLabel: 'Real photo' });
    const x = pw + pad, w = W - x - pad, mid = top + (bottom - top) * 0.46;
    left({ x, y: top + 16 * u, w, h: mid - top - 24 * u });
    right({ x, y: mid, w, h: bottom - mid - 14 * u });
    return;
  }
  const ph = (bottom - top) * (T.tall ? 0.5 : 0.52);
  rsPhotoRow(T, keys, { x: 0, y: top, w: W, h: ph }, { defaultLabel: 'Real photo' });
  ctx.fillStyle = T.col.acc; ctx.fillRect(0, top + ph, W, 6 * u);
  const y0 = top + ph + 30 * u, y1 = bottom - 24 * u;
  if (T.tall) {
    const mid = y0 + (y1 - y0) * 0.45;
    left({ x: pad, y: y0, w: W - pad * 2, h: mid - y0 - 20 * u });
    right({ x: pad, y: mid, w: W - pad * 2, h: y1 - mid });
    return;
  }
  const lw = (W - pad * 3) * 0.52;
  left({ x: pad, y: y0, w: lw, h: y1 - y0 });
  ctx.fillStyle = rgba('#ffffff', 0.5); ctx.fillRect(pad * 1.5 + lw, y0, 2 * u, y1 - y0);
  right({ x: pad * 2 + lw, y: y0, w: W - pad * 3 - lw, h: y1 - y0 });
}

const cornerTag = (T) => T.c.cornerTag ?? 'Quality Work Brighter Tomorrows';

// Framed inset photo with a white border.
function rsInset(T, key, r) {
  const { ctx, u } = T;
  ctx.fillStyle = '#ffffff';
  ctx.shadowColor = 'rgba(0,0,0,.4)'; ctx.shadowBlur = 24 * u; ctx.shadowOffsetY = 6 * u;
  ctx.fillRect(r.x - 7 * u, r.y - 7 * u, r.w + 14 * u, r.h + 14 * u);
  ctx.shadowColor = 'transparent'; ctx.shadowBlur = 0; ctx.shadowOffsetY = 0;
  photo(T, key, r);
}

function rsProject(T) {
  const { W, u, ctx } = T;
  const p = T.p;
  const { top, bottom } = rsFrame(T, { title: p.headline || 'Project Spotlight', kicker: p.kicker, corner: cornerTag(T) });
  const main = p.photos.after || !p.photos.before ? 'after' : 'before';
  const inset = main === 'after' && p.photos.before ? 'before' : (p.extras || [])[0] ? 'x:' + p.extras[0].key : null;
  const pad = 36 * u;
  if (T.wide) {
    const pw = W * 0.54;
    photo(T, main, { x: 0, y: top, w: pw, h: bottom - top });
    if (inset) { const s = (bottom - top) * 0.42; rsInset(T, inset, { x: pw - s * 1.25 - 18 * u, y: bottom - s - 18 * u, w: s * 1.25, h: s }); }
    rsText(T, { x: pw + pad * 0.8, y: top + 22 * u, w: W - pw - pad * 1.6, h: bottom - top - 40 * u }, { titleMax: 56 * u, descMax: 20 * u, signMax: 32 * u, descLines: 4 });
    return;
  }
  const body = bottom - top;
  const mh = body * (T.tall ? 0.5 : 0.48);
  photo(T, main, { x: 0, y: top, w: W, h: mh });
  ctx.fillStyle = T.col.acc; ctx.fillRect(0, top + mh, W, 5 * u);
  let tw = W - pad * 2;
  if (inset) {
    const iw = W * (T.tall ? 0.44 : 0.4);
    const ih = Math.min(bottom - (top + mh) + body * 0.08 - 34 * u, iw * 0.9);
    const ix = W - pad - iw, iy = bottom - 26 * u - ih;
    rsInset(T, inset, { x: ix, y: iy, w: iw, h: ih });
    tw = ix - pad - 34 * u;
  }
  rsText(T, { x: pad, y: top + mh + 28 * u, w: tw, h: bottom - top - mh - 50 * u },
    { titleMax: (T.tall ? 96 : 68) * u, descMax: (T.tall ? 32 : 25) * u, signMax: (T.tall ? 56 : 42) * u, descLines: T.tall ? 8 : 6 });
}

function rsSplit(T) {
  const { W, u } = T;
  const p = T.p;
  const { top, bottom } = rsFrame(T, { title: p.headline || 'Before & After', kicker: p.kicker, corner: cornerTag(T) });
  const pad = 36 * u;
  if (T.wide) {
    const pw = W * 0.56;
    beforeAfter(T, { x: 0, y: top, w: pw, h: bottom - top }, 'side');
    rsText(T, { x: pw + pad * 0.8, y: top + 22 * u, w: W - pw - pad * 1.6, h: bottom - top - 40 * u }, { titleMax: 56 * u, descMax: 20 * u, signMax: 32 * u, descLines: 4 });
    return;
  }
  const body = bottom - top;
  const ph = body * (T.tall ? 0.6 : 0.56);
  beforeAfter(T, { x: 0, y: top, w: W, h: ph }, T.tall ? 'stack' : 'side');
  T.ctx.fillStyle = T.col.acc; T.ctx.fillRect(0, top + ph, W, 5 * u);
  rsText(T, { x: pad, y: top + ph + 28 * u, w: W - pad * 2, h: body - ph - 50 * u },
    { titleMax: (T.tall ? 96 : 72) * u, descMax: (T.tall ? 32 : 26) * u, signMax: (T.tall ? 54 : 42) * u, descLines: T.tall ? 6 : 3 });
}

function rsReview(T) {
  const { W, u, ctx } = T;
  const p = T.p;
  const { top, bottom } = rsFrame(T, { title: p.headline || 'Customer Review', kicker: p.kicker || (p.review.source ? p.review.source : '') });
  const r = { x: 0, y: top, w: W, h: bottom - top };
  if (p.photos.after || p.photos.before) {
    photo(T, p.photos.after ? 'after' : 'before', r);
    ctx.fillStyle = rgba(T.col.pri, 0.86); ctx.fillRect(r.x, r.y, r.w, r.h);
  } else {
    T.slots.push({ key: 'after', ...r, ow: 0, oh: 0 });
    ctx.fillStyle = rgba('#ffffff', 0.04);
    for (let i = -r.h; i < W; i += 60 * u) { ctx.beginPath(); ctx.moveTo(i, r.y); ctx.lineTo(i + 24 * u, r.y); ctx.lineTo(i + 24 * u + r.h, bottom); ctx.lineTo(i + r.h, bottom); ctx.fill(); }
  }
  const pad = (T.wide ? 50 : 70) * u;
  const stars = Math.max(1, Math.min(5, Math.round(Number(p.review.stars) || 5)));
  const starS = (T.wide ? 40 : T.tall ? 76 : 60) * u;
  const text = p.review.text || 'They showed up on time, explained every step, and left the place spotless. Highly recommend!';
  const quote = `“${text.replace(/^["“]|["”]$/g, '')}”`;
  const qFont = { family: 'Inter', weight: '600', line: 1.3 };
  const nameH = 52 * u;
  const avail = r.h - pad * 1.4 - starS - nameH - 60 * u;
  const qOpts = { font: qFont, max: (T.wide ? 34 : T.tall ? 54 : 44) * u, min: 18 * u, color: '#ffffff', align: 'center', maxLines: 10 };
  const dry = fitText(ctx, quote, { x: pad, y: 0, w: W - pad * 2, h: avail }, { ...qOpts, dry: true });
  const block = starS + 30 * u + dry.height + 30 * u + nameH;
  const y = r.y + Math.max(pad * 0.7, (r.h - block) / 2);
  for (let i = 0; i < stars; i++) drawIcon(T, 'star-fill', T.col.acc, W / 2 - (stars * starS * 1.1) / 2 + i * starS * 1.1 + starS * 0.05, y, starS);
  const q = fitText(ctx, quote, { x: pad, y: y + starS + 30 * u, w: W - pad * 2, h: avail }, qOpts);
  const who = (p.review.name ? '— ' + p.review.name : '— Happy customer').toUpperCase();
  const ns = fitSize(ctx, [who], W - pad * 2, RS_HEAD, 46 * u, 20 * u);
  textAt(ctx, who, W / 2, q.bottom + 30 * u + nameH / 2, ns, RS_HEAD, T.col.acc2, 'center');
  if (p.title || p.location) {
    const sub = [p.title, p.location].filter(Boolean).join(' · ');
    fitText(ctx, sub, { x: pad, y: q.bottom + 30 * u + nameH + 4 * u, w: W - pad * 2, h: 34 * u },
      { font: BODY, max: 24 * u, color: rgba('#ffffff', 0.8), align: 'center', maxLines: 1 });
  }
}

export const TEMPLATES = [
  { id: 'rs-hazard', photos: [1, 3], label: 'Hazard Spotlight', house: true, draw: rsHazard, slotNames: { before: 'Photo 1', after: 'Photo 2' } },
  { id: 'rs-watch', photos: [1, 2], label: 'Hazard: Watch Out', house: true, draw: rsWatch, slotNames: { before: 'Photo 1', after: 'Photo 2' } },
  { id: 'rs-project', photos: [1, 2], label: 'Project Spotlight', house: true, draw: rsProject, slotNames: { before: 'Inset photo', after: 'Main photo' } },
  { id: 'rs-split', photos: [2, 2], label: 'Rainier Before & After', house: true, draw: rsSplit },
  { id: 'rs-review', photos: [0, 1], label: 'Customer Review', house: true, draw: rsReview, slotNames: { before: 'Extra photo', after: 'Background photo' } },
  { id: 'split', photos: [2, 2], label: 'Before & After', draw: beforeAfterTemplate('side') },
  { id: 'diagonal', photos: [2, 2], label: 'Diagonal', draw: beforeAfterTemplate('diag') },
  { id: 'spotlight', photos: [1, 2], label: 'Spotlight', draw: (T) => spotlight(T) },
  { id: 'showcase', photos: [1, 1], label: 'Showcase', draw: showcase },
  { id: 'review', photos: [0, 1], label: 'Review', draw: review },
  { id: 'offer', photos: [1, 1], label: 'Offer', draw: offer },
  { id: 'carousel', photos: [2, 11], label: 'Carousel', pages: (p) => ['Cover', 'Before', 'After', ...(p.extras || []).map((_, i) => `Photo ${i + 1}`), 'Details'], draw: carousel },
];
export const templateById = (id) => TEMPLATES.find((t) => t.id === id) || TEMPLATES[0];
// `photos: [min, max]` is how many photos a layout needs and how many it can show.
export const photoCount = (p) => photoKeys(p).length;
// A layout fits when the post has the photos it needs. A post with no photos yet is offered every layout.
export const fitsPhotos = (t, n) => n === 0 || (t.photos?.[0] ?? 1) <= n;
// Slide names for a project (single-image templates have one unnamed page).
export const pagesFor = (p) => { const t = templateById(p.template); return t.pages ? t.pages(p) : ['']; };
export const pageCount = (p) => pagesFor(p).length;

// ---------------------------------------------------------------- entry points
const ICON_NAMES = ['camera', 'chevron-right', 'chevron-down', 'star', 'award', 'shield-check', 'badge-check', 'phone', 'globe', 'map-pin',
  'house', 'handshake', 'calendar-check', 'zap', 'triangle-alert'];

async function prepare(project, client) {
  const col = { pri: client.primary || '#102a43', acc: client.accent || '#f4c430' };
  col.onPri = onColor(col.pri);
  col.onAcc = onColor(col.acc);
  // accent used as text/icons on the primary background; fall back to on-color if contrast is poor
  const contrast = Math.abs(luminance(col.acc) - luminance(col.pri));
  col.acc2 = contrast > 0.2 ? col.acc : col.onPri;
  col.sub = rgba(col.onPri, 0.8);
  const colors = new Set([col.onPri, col.onAcc, col.acc2, '#ffffff', col.acc]);
  const extras = project.extras || [];
  const [before, after, logoImg, icons, extraImgs] = await Promise.all([
    imageFor(project.photos.before), imageFor(project.photos.after), imageFor(client.logo),
    Promise.all([
      ...ICON_NAMES.flatMap((n) => [...colors].map((c) => iconImage(n, c).then((img) => [`${n}|${c}`, img]))),
      ...[...colors].map((c) => iconImage('star', c, 1.5, c).then((img) => [`star-fill|${c}`, img])),
    ]),
    Promise.all(extras.map((x) => imageFor(x.id))),
    ensureFonts(),
  ]);
  const imgs = { before, after, logo: logoImg, extras: extraImgs };
  extras.forEach((x, i) => { imgs['x:' + x.key] = extraImgs[i]; });
  return { col, imgs, icons: new Map(icons) };
}

// Renders a project onto a canvas. Returns photo slots (canvas coordinates) for drag/zoom editing.
function makeT(canvas, project, client, assets, size) {
  if (canvas.width !== size.w) canvas.width = size.w;
  if (canvas.height !== size.h) canvas.height = size.h;
  const ctx = canvas.getContext('2d');
  const W = size.w, H = size.h;
  const f = FONT_STYLES[project.font || client.font] || FONT_STYLES.anton;
  const T = {
    ctx, W, H, p: project, c: client, f, ...assets, slots: [],
    wide: W / H > 1.4, tall: H / W > 1.6, portrait: H / W > 1.15 && H / W <= 1.6,
  };
  T.u = T.wide ? (H / 628) * 0.95 : W / 1080;
  T.ls = ELEMENT_SIZES[project.logoSize || client.logoSize || 'm']?.scale || 1;
  T.qs = ELEMENT_SIZES[project.qrSize || client.qrSize || 'm']?.scale || 1;
  return T;
}

function drawTemplate(T, page) {
  T.ctx.save();
  T.ctx.clearRect(0, 0, T.W, T.H);
  const tpl = templateById(T.p.template);
  tpl.draw(T, Math.min(page, pageCount(T.p) - 1));
  T.ctx.restore();
}

// Renders a project onto a canvas. Returns photo slots (canvas coordinates) for drag/zoom editing.
export async function render(canvas, project, client, page = 0) {
  const size = SIZES[project.size] || SIZES.square;
  const T = makeT(canvas, project, client, await prepare(project, client), size);
  drawTemplate(T, page);
  return T.slots;
}

// Pieces for the video maker: decoded photos plus transparent overlay layers drawn with the
// same brand styling as the still graphics, and the finished post as the closing card.
export async function videoKit(project, client, sizeKey = 'story') {
  const size = SIZES[sizeKey] || SIZES.story;
  const assets = await prepare(project, client);
  const make = (fn, w = size.w, h = size.h) => {
    const cv = document.createElement('canvas');
    const T = makeT(cv, project, client, assets, size);
    if (w !== size.w || h !== size.h) { cv.width = w; cv.height = h; }
    fn(T);
    return cv;
  };
  const probe = makeT(document.createElement('canvas'), project, client, assets, size);
  const { W, H, u } = probe;
  const pad = 64 * u, tagH = 70 * u;
  const endPage = pageCount(project) - 1; // carousel: the details slide
  // Extra photos become quick cuts in the video (up to 6), each with its caption as an overlay.
  const extras = (project.extras || []).filter((x) => assets.imgs['x:' + x.key]).slice(0, 6).map((x) => ({
    img: assets.imgs['x:' + x.key],
    adj: (project.adjust || {})['x:' + x.key] || {},
    cap: x.caption ? make((T) => {
      const { ctx } = T;
      const g = ctx.createLinearGradient(0, H * 0.62, 0, H);
      g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(0,0,0,.65)');
      ctx.fillStyle = g; ctx.fillRect(0, H * 0.62, W, H * 0.38);
      fitText(ctx, x.caption, { x: pad, y: H - pad * 1.6 - 220 * u, w: W - pad * 2, h: 220 * u },
        { font: { family: 'Inter', weight: '800', line: 1.15 }, max: 60 * u, min: 30 * u, color: '#ffffff', valign: 'bottom', maxLines: 3, shadow: true });
    }) : null,
  }));
  return {
    W, H, u,
    extras,
    imgs: assets.imgs,
    col: assets.col,
    adjust: project.adjust || {},
    beforeTag: make((T) => pill(T, 'Before', pad, pad, { h: tagH, bg: 'rgba(15,23,42,.85)', color: '#fff' })),
    afterTag: make((T) => pill(T, 'After', pad, pad, { h: tagH, bg: T.col.acc, color: T.col.onAcc })),
    brand: make((T) => { if (T.p.show.logo) logo(T, W - pad, pad, 96 * u * T.ls, { align: 'right', maxW: W * 0.45 }); }),
    // Slider style shows both labels at once, below the corner logo.
    splitBefore: make((T) => pill(T, 'Before', pad, pad + 96 * u * T.ls + 40 * u, { h: tagH, bg: 'rgba(15,23,42,.85)', color: '#fff' })),
    splitAfter: make((T) => pill(T, 'After', W - pad, pad + 96 * u * T.ls + 40 * u, { h: tagH, bg: T.col.acc, color: T.col.onAcc, align: 'right' })),
    caption: make((T) => {
      const { ctx } = T;
      const top = H * (T.tall ? 0.56 : 0.5);
      const g = ctx.createLinearGradient(0, top, 0, H);
      g.addColorStop(0, rgba(T.col.pri, 0)); g.addColorStop(0.35, rgba(T.col.pri, 0.78)); g.addColorStop(1, rgba(T.col.pri, 0.96));
      ctx.fillStyle = g; ctx.fillRect(0, top, W, H - top);
      const boxH = (H - top) * 0.62;
      const y0 = H - boxH - pad * 0.9;
      tagRow(T, pad, y0, W - pad * 2, 26 * u, T.col.acc2);
      const t = fitText(ctx, T.p.title || 'Your Project Title', { x: pad, y: y0 + 40 * u, w: W - pad * 2, h: boxH * 0.62 },
        { font: T.f, max: (T.tall ? 120 : 96) * u, min: 50 * u, color: T.col.onPri, upper: T.f.upper, maxLines: 3 });
      if (T.p.show.contact) contact(T, pad, t.bottom + 26 * u, W - pad * 2, { size: 34 * u, color: rgba(T.col.onPri, 0.92) });
    }),
    handle: make((T) => {
      const { ctx } = T, s = 120 * u;
      ctx.fillStyle = T.col.acc;
      ctx.beginPath(); ctx.arc(s / 2, s / 2, s / 2 - 4, 0, Math.PI * 2); ctx.fill();
      drawIcon(T, 'chevron-right', T.col.onAcc, s * 0.46, s * 0.26, s * 0.48);
      ctx.save(); ctx.translate(s, 0); ctx.scale(-1, 1);
      drawIcon(T, 'chevron-right', T.col.onAcc, s * 0.46, s * 0.26, s * 0.48);
      ctx.restore();
    }, Math.round(120 * u), Math.round(120 * u)),
    endCard: make((T) => drawTemplate(T, endPage)),
  };
}

export async function renderBlob(project, client, page = 0) {
  const c = document.createElement('canvas');
  await render(c, project, client, page);
  return new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('Could not render image'))), 'image/jpeg', 0.92));
}
