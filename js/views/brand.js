// Brand: Rainier Electric's details used on every graphic: contact info, logo, colors, the footer
// promises and slogan, and hashtags. Stored as a "clients" record for sync.
import { $, $$, esc, chrome, toast, pickFile, debounce, fullView } from '../ui.js';
import { icon } from '../icons.js';
import { state, loadAll, saveClient, rainierClient, brand } from '../store.js';
import { render, currentTemplate, TEMPLATES } from '../render.js';
import { THEMES, ELEMENT_SIZES, themeFor, newProject, RAINIER_BRAND, RAINIER_PILLARS, RAINIER_LOGOS, HEADLINE_TAGS } from '../presets.js';
import { prepareImage, imageFor } from '../images.js';
import { db } from '../db.js';
import { mountSyncButton } from './syncbutton.js';

// Example job for the preview until there is a real post.
const DEMO = {
  title: '200 Amp Panel Upgrade', category: 'Panel Upgrade', location: 'Lancaster, PA',
  description: 'Swapped an old fuse box for a new 200A breaker panel with whole-home surge protection.',
};

// Sample words for layouts the preview post has no text for, so every layout previews filled in (never saved).
const SAMPLE = {
  risks: ['Shock and fire hazard', 'Overheated wiring'], solutions: ['Replaced with a new breaker', 'Tested every circuit'],
  points: ['Never overload outlets or power strips', 'Test GFCI outlets once a month', 'Call a pro if a breaker keeps tripping'],
  review: { text: 'Showed up on time, explained everything and left the place spotless. Highly recommend!', name: 'Sarah M.', stars: 5, source: 'Google' },
};

const sizeSeg = (name, value) => `<div class="mini-seg size-pick" data-size-for="${name}">
  ${Object.entries(ELEMENT_SIZES).map(([k, s]) => `<button data-v="${k}" class="${value === k ? 'on' : ''}" aria-label="${s.name}">${s.label}</button>`).join('')}
</div>`;

export async function brandView(root) {
  await loadAll();
  // Until the first edit, a fresh install shows Rainier's defaults without saving them.
  const c = state.clients.length ? brand() : await rainierClient();
  c.logoSize ||= 'm';

  chrome({ title: 'Brand', tab: 'brand' });
  mountSyncButton();

  const sample = [...state.projects].sort((a, b) => b.updated - a.updated)[0];
  const previewProject = sample ? structuredClone(sample) : newProject({ ...DEMO, template: 'rs-split', subtitle: 'Lancaster, PA', signoff: 'Powered up and ready to go!' });
  previewProject.template = currentTemplate(previewProject.template);
  previewProject.logoSize = '';
  previewProject.show = { logo: true, contact: true };
  for (const k of ['risks', 'solutions', 'points']) if (!(previewProject[k] || []).length) previewProject[k] = SAMPLE[k];
  if (!previewProject.review?.text) previewProject.review = SAMPLE.review;
  if (HEADLINE_TAGS.includes(previewProject.headline)) previewProject.headline = ''; // each layout shows its own title

  const field = (key, label, attrs = '') => `<label class="field"><span>${label}</span><input data-k="${key}" value="${esc(c[key])}" ${attrs}></label>`;
  root.innerHTML = `
  <div class="editor client-editor">
    <section class="stage">
      <div class="canvas-box" id="canvasBox"><canvas id="canvas" aria-label="Brand preview"></canvas>
        <button class="icon-btn full-btn" id="fullBtn" aria-label="View full screen" title="View full screen">${icon('maximize-2')}</button></div>
      <div class="chip-row tight preview-tpl" id="previewTpl" aria-label="Preview the brand on a layout">
        ${TEMPLATES.map((t) => `<button class="chip sm ${previewProject.template === t.id ? 'on' : ''}" data-pt="${t.id}">${esc(t.label)}</button>`).join('')}
      </div>
    </section>
    <div class="editor-panel">
      <section class="pane">
        <h3 class="pane-h">Business</h3>
        ${field('name', 'Company name <small>leave empty to show only the logo</small>', `autocomplete="organization" placeholder="Empty: the logo stands alone"`)}
        <div class="two">
          ${field('phone', 'Phone', `type="tel" autocomplete="tel" placeholder="${esc(RAINIER_BRAND.phone)}"`)}
          ${field('website', 'Website', `type="url" inputmode="url" autocapitalize="off" placeholder="${esc(RAINIER_BRAND.website)}"`)}
        </div>
        ${field('serviceArea', 'Service area <small>the AI mentions it in posts</small>', `placeholder="${esc(RAINIER_BRAND.serviceArea)}"`)}

        <h3 class="pane-h">Color theme</h3>
        <div class="theme-grid" id="themeGrid">
          ${THEMES.map((t) => `<button class="theme-chip" data-theme="${t.id}"><i class="theme-swatch" style="--p:${t.primary};--a:${t.accent}"></i><span>${esc(t.name)}</span></button>`).join('')}
          <button class="theme-chip" data-theme="custom"><i class="theme-swatch custom"></i><span>Custom colors</span></button>
        </div>
        <div class="two custom-colors" id="customColors">
          <label class="color-field"><input type="color" data-k="primary" value="${esc(c.primary)}"><span><b>Background</b><small data-hex="primary">${esc(c.primary)}</small></span></label>
          <label class="color-field"><input type="color" data-k="accent" value="${esc(c.accent)}"><span><b>Accent</b><small data-hex="accent">${esc(c.accent)}</small></span></label>
        </div>

        <h3 class="pane-h">Logo</h3>
        <div class="logo-row">
          <div class="logo-tile" id="logoTile"></div>
          <div class="logo-actions">
            <button class="btn tonal sm" id="logoBtn">${icon('upload')}Upload logo</button>
            <button class="btn text sm" id="logoRemove">Remove</button>
          </div>
        </div>
        <p class="muted small logo-lib-h">Or pick a Rainier Electric logo:</p>
        <div class="logo-lib" id="logoLib">
          ${RAINIER_LOGOS.map((l) => `<button class="logo-lib-item ${l.light ? 'light' : ''}" data-logo-file="${esc(l.file)}" title="${esc(l.name)}"><img src="./icons/logos/${esc(l.file)}" alt="" loading="lazy"><span>${esc(l.name)}</span></button>`).join('')}
        </div>
        <div class="size-row"><span>Logo size</span>${sizeSeg('logo', c.logoSize)}</div>

        <h3 class="pane-h">Footer &amp; header</h3>
        <div class="two">
          ${[0, 1, 2, 3].map((i) => `<label class="field"><span>Promise ${i + 1}</span><input data-pillar="${i}" autocomplete="off" placeholder="${esc(RAINIER_PILLARS[i])}" value="${esc((c.pillars || [])[i] || '')}"></label>`).join('')}
        </div>
        <label class="field"><span>Script slogan <small>bottom-right, handwritten style</small></span>
          <input data-rs="slogan" autocomplete="off" placeholder="${esc(RAINIER_BRAND.slogan)}" value="${esc(c.slogan ?? RAINIER_BRAND.slogan)}"></label>
        <label class="field"><span>Corner tag <small>yellow tag on project posts; leave empty to hide</small></span>
          <input data-rs="cornerTag" autocomplete="off" placeholder="${esc(RAINIER_BRAND.cornerTag)}" value="${esc(c.cornerTag ?? RAINIER_BRAND.cornerTag)}"></label>

        <h3 class="pane-h">Hashtags</h3>
        <label class="field"><textarea data-k="hashtags" rows="2" autocapitalize="off" placeholder="#electrician #panelupgrade">${esc(c.hashtags)}</textarea></label>
      </section>
    </div>
  </div>`;

  const canvas = $('#canvas', root);
  const status = (t) => { const s = $('#appbarSub'); if (s) s.textContent = t; };
  const redraw = debounce(async () => {
    await render(canvas, previewProject, c);
    $('#canvasBox', root).style.setProperty('--ar', `${canvas.width}/${canvas.height}`);
  }, 60);

  let saveTimer = null;
  const save = async () => {
    clearTimeout(saveTimer); saveTimer = null;
    await saveClient(c);
    status('Saved');
  };
  const changed = () => {
    status('Saving…');
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => save().catch((e) => toast('Could not save: ' + e.message)), 450);
    redraw();
  };

  $$('[data-k]', root).forEach((el) => el.addEventListener('input', () => {
    c[el.dataset.k] = el.value.trim();
    if (el.type === 'color') { $(`[data-hex="${el.dataset.k}"]`, root).textContent = el.value; }
    changed();
  }));

  $$('[data-pillar]', root).forEach((el) => el.addEventListener('input', () => {
    const list = [0, 1, 2, 3].map((i) => (c.pillars || [])[i] || '');
    list[+el.dataset.pillar] = el.value.trim();
    c.pillars = list.some(Boolean) ? list.map((x, i) => x || RAINIER_PILLARS[i]) : [];
    changed();
  }));
  $$('[data-rs]', root).forEach((el) => el.addEventListener('input', () => { c[el.dataset.rs] = el.value.trim(); changed(); }));

  // A theme chip is highlighted when the colors match it; "Custom" shows the color pickers.
  let customOpen = !themeFor(c);
  function syncThemes() {
    const match = customOpen ? null : themeFor(c);
    const active = match ? match.id : 'custom';
    $$('[data-theme]', root).forEach((b) => b.classList.toggle('on', b.dataset.theme === active));
    $('#customColors', root).hidden = active !== 'custom';
    for (const k of ['primary', 'accent']) { $(`input[data-k="${k}"]`, root).value = c[k]; $(`[data-hex="${k}"]`, root).textContent = c[k]; }
  }
  $$('[data-theme]', root).forEach((b) => b.onclick = () => {
    if (b.dataset.theme === 'custom') { customOpen = true; syncThemes(); return; }
    const t = THEMES.find((x) => x.id === b.dataset.theme);
    c.primary = t.primary; c.accent = t.accent;
    customOpen = false;
    syncThemes(); changed();
  });

  $$('[data-size-for]', root).forEach((seg) => seg.addEventListener('click', (e) => {
    const b = e.target.closest('[data-v]');
    if (!b) return;
    c.logoSize = b.dataset.v;
    $$('[data-v]', seg).forEach((x) => x.classList.toggle('on', x === b));
    changed();
  }));

  $('#fullBtn', root).onclick = () => fullView(canvas, 'Brand preview').catch((e) => toast(e.message));
  $$('[data-pt]', root).forEach((b) => b.onclick = () => {
    previewProject.template = b.dataset.pt;
    $$('[data-pt]', root).forEach((x) => x.classList.toggle('on', x === b));
    redraw();
  });

  async function renderLogo() {
    const img = await imageFor(c.logo);
    $('#logoTile', root).innerHTML = img ? `<img src="${img.src}" alt="Logo">` : `<span>${icon('image')}<small>No logo</small></span>`;
    $('#logoRemove', root).hidden = !c.logo;
  }
  $('#logoBtn', root).onclick = async () => {
    const f = await pickFile();
    if (!f) return;
    try {
      c.logo = await db.putBlob(await prepareImage(f, { maxEdge: 900, keepAlpha: true }));
      renderLogo(); changed();
    } catch (e) { toast(e.message); }
  };
  $$('[data-logo-file]', root).forEach((b) => b.onclick = async () => {
    try {
      const res = await fetch('./icons/logos/' + b.dataset.logoFile);
      if (!res.ok) throw new Error('Couldn’t load that logo (' + res.status + ').');
      c.logo = await db.putBlob(await res.blob());
      renderLogo(); changed();
    } catch (e) { toast(/fetch/i.test(e.message) ? 'Connect to the internet to add this logo.' : e.message); }
  });
  $('#logoRemove', root).onclick = () => { c.logo = null; renderLogo(); changed(); };

  syncThemes();
  await renderLogo();
  await render(canvas, previewProject, c);
  $('#canvasBox', root).style.setProperty('--ar', `${canvas.width}/${canvas.height}`);

  return async () => { redraw.cancel(); if (saveTimer) await save(); };
}
