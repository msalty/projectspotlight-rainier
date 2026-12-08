import { $, $$, esc, chrome, sheet, confirmSheet, toast, debounce, pickFile, busy, fullView } from '../ui.js';
import { icon } from '../icons.js';
import { state, loadAll, clientFor, saveProject, deleteProject } from '../store.js';
import { render, renderBlob, TEMPLATES, templateById, currentTemplate, photoKeys, photoCount, fitsPhotos } from '../render.js';
import { SIZES, HEADLINE_TAGS, ELEMENT_SIZES, JOB_CATEGORIES } from '../presets.js';
import { prepareImage, imageFor } from '../images.js';
import { db, collectGarbage } from '../db.js';
import { buildCaption, composeCaption } from '../caption.js';
import { getConfig, isConnected, saveGraphicsToDrive } from '../sync.js';
import { analyzeProject, rewriteProject, aiStatus, projectPhotos, POST_KINDS } from '../ai.js';
import { photoMeta, currentPosition, placeName } from '../location.js';
import { makeVideo, VIDEO_STYLES, VIDEO_SIZES } from '../video.js';

let lastTab = 'photos';
const touchUI = matchMedia('(pointer: coarse)').matches;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

export const NETWORKS = [['facebook', 'Facebook'], ['instagram', 'Instagram'], ['google', 'Google']];

const KIND_LABEL = {
  hazard: 'hazard spotlight', before_after: 'before & after', fixed: 'found & fixed', project: 'project spotlight', in_progress: 'work-in-progress',
  promo: 'service promo', tips: 'safety tips', review: 'customer review', other: 'project',
};

export async function editorView(root, id, query = '') {
  await loadAll();
  let p = state.projects.find((x) => x.id === id);
  let persisted = !!p;
  if (!p && state.pendingProject?.id === id) p = state.pendingProject;
  if (!p) { toast('Project not found'); location.replace('#/'); return; }
  p.notes ??= ''; p.photoMeta ||= {};
  p.template = currentTemplate(p.template); // posts saved with a retired layout open in the closest Rainier one
  p.marks ||= {}; p.risks ||= []; p.solutions ||= [];
  p.subtitle ??= ''; p.kicker ??= ''; p.signoff ??= ''; p.callout ??= '';
  p.review = { text: '', name: '', stars: 5, source: '', ...(p.review || {}) };
  const autoAi = new URLSearchParams(query).get('ai') === '1';
  if (autoAi) history.replaceState(null, '', '#/p/' + p.id);
  let aiKind = '';
  const client = clientFor(p);
  let slots = [], selected = p.photos.after ? 'after' : 'before';
  let tab = lastTab;

  chrome({
    title: p.title || 'New project', back: '#/',
    actions: `<button class="icon-btn" id="moreBtn" aria-label="Project options">${icon('ellipsis-vertical')}</button>`,
  });

  root.innerHTML = `
  <div class="editor">
    <section class="stage" id="stage">
      <div class="canvas-box" id="canvasBox">
        <canvas id="canvas" width="1080" height="1080" aria-label="Design preview"></canvas>
        <button class="icon-btn full-btn" id="fullBtn" aria-label="View full screen" title="View full screen">${icon('maximize-2')}</button>
      </div>
      <p class="stage-hint">${icon('move')}<span>${touchUI ? 'Drag a photo to reposition · pinch to zoom' : 'Drag a photo to reposition · scroll to zoom'}</span></p>
    </section>

    <div class="editor-panel">
      <nav class="seg-tabs" role="tablist">
        ${[['photos', 'camera', 'Photos'], ['details', 'pencil', 'Details'], ['design', 'layout-template', 'Design'], ['share', 'share', 'Share']]
          .map(([k, ic, l]) => `<button role="tab" data-tab="${k}" class="${tab === k ? 'on' : ''}">${icon(ic)}<span>${l}</span></button>`).join('')}
      </nav>

      <section class="pane" data-pane="photos">
        <div class="slot-grid">
          ${['before', 'after'].map((k) => `
            <div class="slot-tile" data-slot="${k}">
              <div class="slot-media"></div>
              <span class="slot-label ${k}">${k}</span>
              <div class="slot-actions"></div>
            </div>`).join('')}
        </div>
        <div class="row gap">
          <button class="btn tonal sm" id="swapBtn">${icon('images')}Swap before / after</button>
        </div>
        <section class="extras">
          <h3 class="pane-h">More photos <small id="extrasCount"></small></h3>
          <p class="muted small">Progress shots and close-ups. The AI looks at all of them, Hazard Spotlight can show up to three photos, and each one becomes a quick cut in videos.</p>
          <div class="extras-list" id="extrasList"></div>
          <div class="row gap" id="extrasAdd">
            ${touchUI ? `<button class="btn tonal sm" data-xadd="camera">${icon('camera')}Camera</button>` : ''}
            <button class="btn tonal sm" data-xadd="library">${icon('images')}Add photos</button>
          </div>
        </section>
        <div class="card adjust" id="adjust">
          <div class="adjust-head"><b>Position</b>
            <div class="mini-seg">${['before', 'after'].map((k) => `<button data-sel="${k}">${k}</button>`).join('')}</div>
          </div>
          <label class="range">${icon('zoom-in')}<input type="range" id="zoom" min="1" max="4" step="0.01" aria-label="Zoom"></label>
          <button class="btn text sm" id="resetAdj">Reset position</button>
        </div>
      </section>

      <section class="pane" data-pane="details">
        <div class="card ai-card" id="aiCard">
          <div class="ai-head">${icon('wand-sparkles')}<b>Let AI build this post</b><small id="aiStatus"></small></div>
          <p class="muted small">AI looks at the photos, decides what they show and writes everything on the graphic. Your photos are never changed.</p>
          <div class="chip-row tight" id="kindChips">${POST_KINDS.map(([k, l]) => `<button class="chip sm" data-kind="${k}">${esc(l)}</button>`).join('')}</div>
          <textarea id="fNotes" rows="2" placeholder="Optional: a few words — e.g. found this in an attic in Lititz, customer is replacing it">${esc(p.notes)}</textarea>
          <button class="btn primary" id="aiBtn">${icon('scan-eye')}<span>Analyze photos &amp; write everything</span></button>
          <div class="rewrite" id="rewritePost">
            <span class="rewrite-label">Quick changes</span>
            <div class="chip-row tight">
              <button class="chip sm" data-rw="shorter">${icon('scissors')}Shorter</button>
              <button class="chip sm" data-rw="punchier">${icon('zap')}Punchier</button>
              <button class="chip sm" data-rw="angle">${icon('refresh-cw')}Another angle</button>
              <button class="chip sm" id="nextLayout">${icon('shuffle')}Try another layout</button>
            </div>
          </div>
          <p class="ai-plan small" id="aiPlan" hidden></p>
          <p class="muted small" id="aiNote" hidden></p>
        </div>
        <label class="field"><span>Project title</span><input id="fTitle" autocomplete="off" enterkeyhint="next" placeholder="e.g. 200A Panel Upgrade" value="${esc(p.title)}"></label>
        <div class="field"><span>Category</span>
          <input id="fCategory" autocomplete="off" enterkeyhint="next" placeholder="Panel Upgrade, EV Charger…" value="${esc(p.category)}">
          <div class="chip-row tight" id="catChips"></div>
        </div>
        <div class="field"><span>Location <small>town and state only</small></span>
          <div class="row gap">
            <input id="fLocation" autocomplete="address-level2" enterkeyhint="next" placeholder="Lancaster, PA" value="${esc(p.location)}">
            <button class="btn tonal sm loc-btn" id="gpsBtn" aria-label="Use my current location">${icon('locate-fixed')}<span>Here</span></button>
          </div>
          <div class="chip-row tight" id="locChips"></div>
        </div>
        <label class="field"><span>Description <small id="descCount"></small></span>
          <textarea id="fDesc" rows="4" placeholder="What did you do? Keep it short — 1–3 sentences work best.">${esc(p.description)}</textarea></label>
        <div id="rsFields"></div>
        <div class="field"><span>Headline tag</span>
          <input id="fHeadline" autocomplete="off" placeholder="Project Spotlight" value="${esc(p.headline)}">
          <div class="chip-row tight">${HEADLINE_TAGS.map((t) => `<button class="chip sm" data-headline="${esc(t)}">${esc(t)}</button>`).join('')}</div>
        </div>
      </section>

      <section class="pane" data-pane="design">
        <h3 class="pane-h">Template</h3>
        <div class="tpl-strip" id="tplStrip">
          ${TEMPLATES.map((t) => `<button class="tpl" data-tpl="${t.id}"><canvas></canvas><span>${esc(t.label)}</span></button>`).join('')}
        </div>
        <p class="muted small" id="tplNote" hidden></p>
        <h3 class="pane-h">Size</h3>
        <div class="size-seg">
          ${Object.entries(SIZES).map(([k, s]) => `<button data-size="${k}"><i style="--ar:${s.w}/${s.h}"></i><b>${s.label}</b><small>${s.hint}</small></button>`).join('')}
        </div>
        <h3 class="pane-h">Show on graphic</h3>
        <div class="card list">
          ${[['logo', 'Logo', 'image'], ['contact', 'Phone & website', 'phone']]
            .map(([k, l, ic]) => `<label class="switch-row">${icon(ic)}<span>${l}</span><input type="checkbox" role="switch" data-show="${k}"></label>`).join('')}
        </div>
        <div class="card list sizes">
          ${[['logoSize', 'Logo size', 'image']].map(([k, l, ic]) => `
            <div class="switch-row" data-size-row="${k}">${icon(ic)}<span>${l}</span>
              <div class="mini-seg" data-psize="${k}">
                <button data-v="" title="Use your brand's setting">Brand</button>
                ${Object.entries(ELEMENT_SIZES).map(([v, z]) => `<button data-v="${v}" aria-label="${z.name}">${z.label}</button>`).join('')}
              </div>
            </div>`).join('')}
        </div>
      </section>

      <section class="pane" data-pane="share">
        <div class="card sizes-card">
          <div class="video-head">${icon('images')}<div><b>Every size at once</b><small>Feed, Story and Landscape (for Google and Facebook links), ready to post everywhere.</small></div></div>
          <div class="row gap">
            <button class="btn primary sm" id="allShare">${icon('share')}Share all sizes</button>
            <button class="btn tonal sm" id="allSave">${icon('download')}Save all</button>
          </div>
        </div>
        <div class="card posted-card" id="postedCard">
          <div class="video-head">${icon('badge-check')}<div><b>Posted to</b><small>Tap where you've posted it, to keep track on the Projects screen.</small></div></div>
          <div class="posted-chips">${NETWORKS.map(([k, l]) => `<button class="chip sm" data-net="${k}">${esc(l)}</button>`).join('')}</div>
        </div>
        <div class="card drive-card" id="driveCard" hidden>
          ${icon('folder-open')}<div><b>Save to Google Drive</b><small>Keeps a copy of the finished graphic in your Graphics folder.</small></div>
          <button class="btn tonal sm" id="driveBtn">${icon('upload')}Save</button>
        </div>
        <div class="card video-card" id="videoCard">
          <div class="video-head">${icon('clapperboard')}<div><b>Video for Reels &amp; Stories</b><small>A short animated before &amp; after. Add music in Instagram or TikTok.</small></div></div>
          <div class="chip-row tight" id="vidStyles">${Object.entries(VIDEO_STYLES).map(([k, v]) => `<button class="chip sm" data-vstyle="${k}" title="${esc(v.hint)}">${esc(v.label)}</button>`).join('')}</div>
          <div class="vid-sizes">${Object.entries(VIDEO_SIZES).map(([k, v]) => `<button data-vsize="${k}"><b>${v.label}</b><small>${esc(v.hint)}</small></button>`).join('')}</div>
          <button class="btn primary" id="vidMake">${icon('film')}<span>Make video</span></button>
          <div class="vid-progress" id="vidProgress" hidden><div class="vid-bar"><i id="vidBar"></i></div><button class="btn text sm" id="vidCancel">Cancel</button></div>
          <div class="vid-result" id="vidResult" hidden>
            <video id="vidPlayer" playsinline muted loop autoplay controls></video>
            <p class="muted small" id="vidNote"></p>
            <div class="row gap">
              <button class="btn primary" id="vidShare">${icon('share')}Share video</button>
              <button class="btn tonal" id="vidSave">${icon('download')}Save</button>
            </div>
          </div>
        </div>
        <div class="field"><span>Caption <small>copied automatically when you share</small></span>
          <textarea id="fCaption" rows="9"></textarea>
          <div class="row gap">
            <button class="btn tonal sm" id="copyCaption">${icon('copy')}Copy caption</button>
            <button class="btn text sm" id="resetCaption">Reset</button>
          </div>
          <div class="rewrite" id="rewriteCaption">
            <span class="rewrite-label">Rewrite with AI</span>
            <div class="chip-row tight">
              <button class="chip sm" data-rwc="shorter">${icon('scissors')}Shorter</button>
              <button class="chip sm" data-rwc="punchier">${icon('zap')}Punchier</button>
              <button class="chip sm" data-rwc="angle">${icon('refresh-cw')}Another angle</button>
            </div>
          </div>
        </div>
        <p class="muted small">Tip: Instagram ignores text from the share sheet — paste the caption after choosing your photo.</p>
      </section>
    </div>
  </div>
  <div class="action-bar">
    <button class="btn tonal" id="saveBtn">${icon('download')}<span>Save</span></button>
    <button class="btn primary" id="shareBtn">${icon('share')}<span>Share</span></button>
  </div>`;

  const canvas = $('#canvas', root);
  const status = (t) => { const s = $('#appbarSub'); if (s) s.textContent = t; };

  // ------------------------------------------------------------ saving
  const isEmpty = () => !p.title && !p.description && !p.photos.before && !p.photos.after;
  let saveTimer = null;
  async function save() {
    clearTimeout(saveTimer); saveTimer = null;
    if (!persisted && isEmpty()) { status(''); return; }
    await saveProject(p);
    if (!persisted && state.pendingProject?.id === p.id) state.pendingProject = null;
    persisted = true;
    status('Saved on this device');
  }
  function changed({ redraw: rd = true } = {}) {
    p.updated = Date.now();
    status('Saving…');
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => save().catch((e) => toast('Could not save: ' + e.message)), 450);
    if (rd) redraw();
  }

  // ------------------------------------------------------------ rendering
  let drawing = false, again = false;
  async function redraw() {
    if (drawing) { again = true; return; }
    drawing = true;
    try { slots = await render(canvas, p, client); } catch (e) { console.error(e); }
    drawing = false;
    if (again) { again = false; return redraw(); }
    updateAspect();
    prerender();
    if (tab === 'design') thumbsLater();
  }
  const frame = () => new Promise((r) => requestAnimationFrame(r));
  let rafPending = false;
  const redrawSoon = () => { if (!rafPending) { rafPending = true; frame().then(() => { rafPending = false; redraw(); }); } };

  function updateAspect() {
    const s = SIZES[p.size] || SIZES.square;
    $('#canvasBox', root).style.setProperty('--ar', `${s.w}/${s.h}`);
  }

  // ------------------------------------------------------------ tabs
  function showTab(k) {
    tab = lastTab = k;
    $('.editor', root).dataset.tab = k;
    $$('.seg-tabs button', root).forEach((b) => b.classList.toggle('on', b.dataset.tab === k));
    $$('.pane', root).forEach((s) => s.hidden = s.dataset.pane !== k);
    if (k === 'design') thumbsLater(0);
    if (k === 'share') { refreshCaption(); syncVideoUI?.(); }
  }
  $$('.seg-tabs button', root).forEach((b) => b.onclick = () => showTab(b.dataset.tab));

  // Shrink the preview while the keyboard is open on phones.
  root.addEventListener('focusin', (e) => { if (e.target.matches('input:not([type=checkbox]):not([type=range]),textarea,select')) document.body.classList.add('typing'); });
  root.addEventListener('focusout', () => setTimeout(() => { if (!document.activeElement?.matches('input,textarea,select')) document.body.classList.remove('typing'); }, 60));

  // ------------------------------------------------------------ photos
  // Layouts that need more photos than the post has are hidden (the current one always stays).
  function syncTplStrip() {
    const n = photoCount(p);
    let hidden = 0;
    for (const b of $$('[data-tpl]', root)) {
      const off = b.dataset.tpl !== p.template && !fitsPhotos(templateById(b.dataset.tpl), n);
      if (b.hidden !== off) { b.hidden = off; if (!off) thumbsLater(); }
      hidden += off;
    }
    const note = $('#tplNote', root);
    note.hidden = !hidden;
    note.textContent = n === 1 ? 'Showing layouts for one photo. Add another photo for the before & after layouts.' : '';
  }

  async function renderSlots() {
    syncTplStrip();
    for (const tile of $$('.slot-tile', root)) {
      const k = tile.dataset.slot, id = p.photos[k];
      const media = $('.slot-media', tile), acts = $('.slot-actions', tile);
      const name = slotName(k);
      $('.slot-label', tile).textContent = name;
      tile.classList.toggle('filled', !!id);
      tile.classList.toggle('selected', k === selected && !!id);
      if (id) {
        const img = await imageFor(id);
        media.innerHTML = img ? `<img src="${img.src}" alt="${k} photo">` : '';
        acts.innerHTML = `<button class="icon-btn glass" data-act="replace" aria-label="Replace ${k} photo">${icon('camera')}</button>
          <button class="icon-btn glass" data-act="remove" aria-label="Remove ${k} photo">${icon('trash-2')}</button>`;
      } else {
        media.innerHTML = `<div class="slot-empty">${icon(k === 'before' ? 'image' : 'sparkles')}<b>Add ${esc(name.toLowerCase().replace(/ photo$/, ''))} photo</b></div>`;
        acts.innerHTML = `${touchUI ? `<button class="btn primary sm" data-act="camera">${icon('camera')}Camera</button>` : ''}
          <button class="btn ${touchUI ? 'tonal' : 'primary'} sm" data-act="library">${icon('images')}${touchUI ? 'Library' : 'Choose photo'}</button>`;
      }
    }
    $$('[data-sel]', root).forEach((b) => { b.classList.toggle('on', b.dataset.sel === selected); b.textContent = slotName(b.dataset.sel); });
    $('#zoom', root).value = (p.adjust[selected] || {}).zoom || 1;
    $('#adjust', root).hidden = !p.photos.before && !p.photos.after;
    // Until both photos are in, a big empty preview just pushes the photo buttons off screen.
    $('.editor', root).classList.toggle('needs-photos', !p.photos.before || !p.photos.after);
  }

  function slotName(k) { return templateById(p.template).slotNames?.[k] || k; }

  async function addPhoto(k, capture) {
    const file = await pickFile({ capture });
    if (!file) return;
    const tile = $(`.slot-tile[data-slot="${k}"]`, root);
    tile.classList.add('busy');
    try {
      const [blob, meta] = await Promise.all([prepareImage(file), photoMeta(file)]);
      p.photos[k] = await db.putBlob(blob);
      delete p.adjust[k];
      p.photoMeta[k] = meta;
      if (meta.lat != null) locationFromPhoto(k, meta);
      selected = k;
      changed();
      await renderSlots();
    } catch (e) {
      toast(e.message);
    } finally {
      tile.classList.remove('busy');
    }
  }

  root.querySelector('.slot-grid').addEventListener('click', async (e) => {
    const tile = e.target.closest('.slot-tile');
    if (!tile) return;
    const k = tile.dataset.slot;
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act === 'camera') return addPhoto(k, true);
    if (act === 'library') return addPhoto(k, false);
    if (act === 'remove') {
      p.photos[k] = null; delete p.adjust[k]; delete p.photoMeta[k]; changed(); renderSlots(); renderLocChips(); return;
    }
    if (act === 'replace') {
      if (!touchUI) return addPhoto(k, false);
      const v = await sheet({ title: `Replace ${slotName(k).toLowerCase()}`, actions: [{ label: 'Take photo', icon: 'camera', value: 'c' }, { label: 'Choose from library', icon: 'images', value: 'l' }] });
      if (v) addPhoto(k, v === 'c');
      return;
    }
    if (!p.photos[k]) return addPhoto(k, false);
    selected = k; renderSlots();
  });

  // ------------------------------------------------------------ extra photos
  const MAX_EXTRAS = 8;
  p.extras ||= [];
  const hasPhoto = (key) => (key.startsWith('x:') ? p.extras.some((x) => 'x:' + x.key === key) : !!p.photos[key]);

  async function renderExtras() {
    syncTplStrip();
    $('#extrasCount', root).textContent = p.extras.length ? `${p.extras.length} of ${MAX_EXTRAS}` : '';
    $('#extrasAdd', root).hidden = p.extras.length >= MAX_EXTRAS;
    const list = $('#extrasList', root);
    list.innerHTML = p.extras.map((x, i) => `
      <div class="extra-row" data-x="${x.key}">
        <button class="extra-thumb" data-xact="show" aria-label="Show photo ${i + 1} in the preview"><img alt=""></button>
        <input class="extra-cap" data-xcap="${x.key}" value="${esc(x.caption)}" placeholder="Caption (optional)" enterkeyhint="done" autocomplete="off">
        <div class="extra-btns">
          <button class="icon-btn sm" data-xact="up" aria-label="Move up" ${i === 0 ? 'disabled' : ''}>${icon('chevron-down', 'flip')}</button>
          <button class="icon-btn sm" data-xact="down" aria-label="Move down" ${i === p.extras.length - 1 ? 'disabled' : ''}>${icon('chevron-down')}</button>
          <button class="icon-btn sm" data-xact="del" aria-label="Remove photo">${icon('trash-2')}</button>
        </div>
      </div>`).join('');
    for (const x of p.extras) {
      const img = await imageFor(x.id);
      const el = $(`[data-x="${x.key}"] img`, list);
      if (img && el) el.src = img.src;
    }
  }

  async function addExtras(capture) {
    const picked = await pickFile({ capture, multiple: !capture });
    if (!picked) return;
    const files = (Array.isArray(picked) ? picked : [picked]).slice(0, MAX_EXTRAS - p.extras.length);
    const add = $('#extrasAdd', root);
    add.classList.add('busy');
    let added = 0;
    try {
      for (const file of files) {
        const [blob, meta] = await Promise.all([prepareImage(file), photoMeta(file)]);
        const x = { key: crypto.randomUUID().slice(0, 8), id: await db.putBlob(blob), caption: '' };
        p.extras.push(x);
        p.photoMeta['x:' + x.key] = meta;
        if (meta.lat != null) locationFromPhoto('new', meta);
        added++;
      }
    } catch (e) { toast(e.message); } finally { add.classList.remove('busy'); }
    if (!added) return;
    changed();
    await renderExtras();
    renderRsFields();
  }
  $$('[data-xadd]', root).forEach((b) => b.onclick = () => addExtras(b.dataset.xadd === 'camera'));

  $('#extrasList', root).addEventListener('click', (e) => {
    const act = e.target.closest('[data-xact]')?.dataset.xact;
    const row = e.target.closest('[data-x]');
    if (!act || !row) return;
    const i = p.extras.findIndex((x) => x.key === row.dataset.x);
    if (i < 0) return;
    if (act === 'show') {
      const key = 'x:' + p.extras[i].key;
      if (!slots.some((s) => s.key === key)) { toast('This layout doesn’t show this photo. It’s used in videos and by the AI.'); return; }
      selected = key; renderSlots(); window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    if (act === 'up' && i > 0) [p.extras[i - 1], p.extras[i]] = [p.extras[i], p.extras[i - 1]];
    if (act === 'down' && i < p.extras.length - 1) [p.extras[i + 1], p.extras[i]] = [p.extras[i], p.extras[i + 1]];
    if (act === 'del') {
      const [x] = p.extras.splice(i, 1);
      delete p.adjust['x:' + x.key];
      delete p.photoMeta['x:' + x.key];
      renderLocChips();
      if (selected === 'x:' + x.key) selected = p.photos.after ? 'after' : 'before';
    }
    changed();
    renderExtras();
    renderRsFields();
  });
  $('#extrasList', root).addEventListener('input', (e) => {
    const key = e.target.dataset.xcap;
    const x = key && p.extras.find((y) => y.key === key);
    if (!x) return;
    x.caption = e.target.value;
    changed({ redraw: false });
  });

  $('#swapBtn', root).onclick = () => {
    p.photos = { before: p.photos.after, after: p.photos.before };
    p.adjust = { before: p.adjust.after, after: p.adjust.before };
    p.photoMeta = { ...p.photoMeta, before: p.photoMeta.after, after: p.photoMeta.before };
    p.marks = { ...p.marks, before: p.marks.after, after: p.marks.before };
    changed(); renderSlots(); renderRsFields();
  };
  $$('[data-sel]', root).forEach((b) => b.onclick = () => { selected = b.dataset.sel; renderSlots(); });
  const adj = (k) => (p.adjust[k] ||= { fx: 0.5, fy: 0.5, zoom: 1 });
  $('#zoom', root).oninput = (e) => { adj(selected).zoom = +e.target.value; redrawSoon(); };
  $('#zoom', root).onchange = () => changed({ redraw: false });
  $('#resetAdj', root).onclick = () => { delete p.adjust[selected]; changed(); renderSlots(); };

  // ------------------------------------------------------------ drag & pinch on the preview
  const hitCtx = document.createElement('canvas').getContext('2d');
  const pointers = new Map();
  let gesture = null;
  const toCanvas = (e) => {
    const r = canvas.getBoundingClientRect();
    return { x: ((e.clientX - r.left) * canvas.width) / r.width, y: ((e.clientY - r.top) * canvas.height) / r.height };
  };
  const hit = (pt) => [...slots].reverse().find((s) => (s.path ? hitCtx.isPointInPath(s.path, pt.x, pt.y)
    : pt.x >= s.x && pt.x <= s.x + s.w && pt.y >= s.y && pt.y <= s.y + s.h));
  const slotNow = (k) => slots.find((s) => s.key === k);
  const dist = () => { const [a, b] = [...pointers.values()]; return Math.hypot(a.x - b.x, a.y - b.y); };
  const startPan = (pt, key) => { gesture = { key, mode: 'pan', start: pt, a0: { ...adj(key) } }; };

  canvas.addEventListener('pointerdown', (e) => {
    const pt = toCanvas(e);
    pointers.set(e.pointerId, pt);
    if (pointers.size === 1) {
      const s = hit(pt);
      if (!s || !hasPhoto(s.key)) { gesture = null; return; }
      canvas.setPointerCapture(e.pointerId);
      startPan(pt, s.key);
      if (selected !== s.key) { selected = s.key; renderSlots(); }
      canvas.classList.add('dragging');
    } else if (pointers.size === 2 && gesture) {
      canvas.setPointerCapture(e.pointerId);
      gesture = { key: gesture.key, mode: 'pinch', d0: dist(), a0: { ...adj(gesture.key) } };
    }
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!pointers.has(e.pointerId)) return;
    const pt = toCanvas(e);
    pointers.set(e.pointerId, pt);
    if (!gesture) return;
    const a = adj(gesture.key), s = slotNow(gesture.key);
    if (gesture.mode === 'pan' && s) {
      if (s.ow > 0.5) a.fx = clamp(gesture.a0.fx - (pt.x - gesture.start.x) / s.ow, 0, 1);
      if (s.oh > 0.5) a.fy = clamp(gesture.a0.fy - (pt.y - gesture.start.y) / s.oh, 0, 1);
    } else if (gesture.mode === 'pinch' && pointers.size >= 2) {
      a.zoom = clamp(gesture.a0.zoom * (dist() / gesture.d0), 1, 4);
      $('#zoom', root).value = a.zoom;
    }
    redrawSoon();
  });
  const endPointer = (e) => {
    if (!pointers.delete(e.pointerId)) return;
    if (gesture && pointers.size === 1) { startPan([...pointers.values()][0], gesture.key); return; }
    if (pointers.size === 0) {
      canvas.classList.remove('dragging');
      if (gesture) { gesture = null; changed({ redraw: false }); }
    }
  };
  canvas.addEventListener('pointerup', endPointer);
  canvas.addEventListener('pointercancel', endPointer);
  canvas.addEventListener('wheel', (e) => {
    const s = hit(toCanvas(e));
    if (!s || !hasPhoto(s.key)) return;
    e.preventDefault();
    const a = adj(s.key);
    a.zoom = clamp(a.zoom * (1 - e.deltaY * 0.0015), 1, 4);
    selected = s.key;
    $('#zoom', root).value = a.zoom;
    redrawSoon();
    saveWheel();
  }, { passive: false });
  const saveWheel = debounce(() => changed({ redraw: false }), 400);

  // ------------------------------------------------------------ details
  const bindText = (sel, key, after) => {
    $(sel, root).addEventListener('input', (e) => { p[key] = e.target.value; changed(); after?.(); });
  };
  bindText('#fTitle', 'title', () => { $('#appbar h1').textContent = p.title || 'New project'; });
  bindText('#fCategory', 'category', () => renderCatChips());
  bindText('#fLocation', 'location');
  bindText('#fDesc', 'description', () => updateCount());
  bindText('#fHeadline', 'headline');
  const updateCount = () => { $('#descCount', root).textContent = p.description ? `${p.description.length} chars` : ''; };
  updateCount();
  $$('[data-headline]', root).forEach((b) => b.onclick = () => { p.headline = b.dataset.headline; $('#fHeadline', root).value = p.headline; changed(); });

  function renderCatChips() {
    const cats = JOB_CATEGORIES;
    $('#catChips', root).innerHTML = cats.map((c) => `<button class="chip sm ${c === p.category ? 'on' : ''}" data-cat="${esc(c)}">${esc(c)}</button>`).join('');
    $$('[data-cat]', root).forEach((b) => b.onclick = () => { p.category = b.dataset.cat; $('#fCategory', root).value = p.category; changed(); renderCatChips(); });
  }

  // ------------------------------------------------------------ location
  const setLocation = (place) => {
    const prev = p.location;
    p.location = place;
    $('#fLocation', root).value = place;
    changed();
    renderLocChips();
    return prev;
  };
  // A new photo with GPS data fills an empty location; otherwise it's offered as a chip.
  async function locationFromPhoto(k, meta) {
    try {
      const place = await placeName(meta.lat, meta.lon);
      if (!place) return;
      meta.place = place;
      if (!p.location) {
        const prev = setLocation(place);
        toast(`Location set from the ${k} photo: ${place}`, { label: 'Undo', onClick: () => setLocation(prev) });
      } else renderLocChips();
    } catch { /* offline: the chip can be used later */ }
  }
  function renderLocChips() {
    const places = [...new Set(Object.values(p.photoMeta || {}).map((m) => m && m.place).filter((x) => x && x !== p.location))];
    $('#locChips', root).innerHTML = places.map((pl) => `<button class="chip sm" data-place="${esc(pl)}">${icon('map-pin')}From photo: ${esc(pl)}</button>`).join('');
    $$('[data-place]', root).forEach((b) => b.onclick = () => setLocation(b.dataset.place));
  }
  $('#gpsBtn', root).onclick = async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    btn.classList.add('spin');
    try {
      const pos = await currentPosition();
      const place = await placeName(pos.lat, pos.lon);
      if (!place) throw new Error('Couldn\'t find a town for your location.');
      const prev = setLocation(place);
      toast(`Location set to ${place}`, prev ? { label: 'Undo', onClick: () => setLocation(prev) } : null);
    } catch (err) { toast(err.message); } finally { btn.disabled = false; btn.classList.remove('spin'); }
  };

  // ------------------------------------------------------------ AI: analyze photos and build the post
  $('#fNotes', root).addEventListener('input', (e) => { p.notes = e.target.value; changed({ redraw: false }); });
  const syncKind = () => $$('[data-kind]', root).forEach((b) => b.classList.toggle('on', b.dataset.kind === aiKind));
  $$('[data-kind]', root).forEach((b) => b.onclick = () => { aiKind = b.dataset.kind; syncKind(); });
  syncKind();

  let aiReady = false;
  async function aiAvailability() {
    const note = $('#aiNote', root), plan = $('#aiPlan', root);
    let msg = '';
    let st = null;
    try {
      st = await aiStatus();
      if (st.off === 'google') msg = 'Connect Google Sync in Settings, then connect your ChatGPT plan, to turn on AI.';
      else if (st.off === 'outdated') msg = 'Your Google script needs a one-time update to turn on AI — see Settings → AI.';
      else if (!st.provider) msg = st.chatgpt?.connected && !st.chatgpt.plan ? 'ChatGPT plan use isn’t allowed yet — reconnect in Settings → AI.' : 'Connect your ChatGPT plan in Settings → AI to turn this on.';
    } catch { msg = navigator.onLine ? 'Couldn’t reach your Google script.' : 'AI needs an internet connection.'; }
    aiReady = !msg;
    note.innerHTML = msg ? `${esc(msg)} <a href="#/settings">Open Settings</a>` : '';
    note.hidden = !msg;
    $('#aiCard', root).classList.toggle('off', !!msg);
    plan.hidden = !(st && st.provider === 'chatgpt');
    if (!plan.hidden) plan.innerHTML = `${icon('sparkles')}<span>Using ChatGPT plan</span><a href="${esc(st.usageUrl)}" target="_blank" rel="noopener">Manage usage</a>`;
    return aiReady;
  }

  // Re-syncs every input after the AI (or Undo) replaced the project's content.
  function refreshAll() {
    $('#fTitle', root).value = p.title;
    $('#fDesc', root).value = p.description;
    $('#fCategory', root).value = p.category;
    $('#fHeadline', root).value = p.headline;
    $('#fLocation', root).value = p.location;
    $('#appbar h1').textContent = p.title || 'New project';
    updateCount(); renderCatChips(); renderLocChips(); renderRsFields(); renderExtras(); syncDesign(); refreshCaption();
    selected = p.photos.after ? 'after' : 'before';
    renderSlots();
  }

  async function runAi() {
    if (!projectPhotos(p).length && !p.notes.trim()) { toast('Add a photo first.'); showTab('photos'); return; }
    if (!aiReady && !await aiAvailability()) { toast($('#aiNote', root).textContent.replace(/Open Settings$/, '').trim()); return; }
    const btn = $('#aiBtn', root);
    btn.disabled = true;
    const before = structuredClone(p);
    const ov = busy('Looking at your photos…');
    try {
      const info = await analyzeProject(p, client, { notes: p.notes, kind: aiKind, onStep: ov.set });
      refreshAll();
      changed();
      showTab('details');
      const undo = () => { for (const k of Object.keys(p)) delete p[k]; Object.assign(p, structuredClone(before)); refreshAll(); changed(); };
      toast(`Built a ${KIND_LABEL[info.kind] || 'project'} post — check it and share`, { label: 'Undo', onClick: undo });
    } catch (err) {
      toast(err.message);
    } finally {
      ov.close();
      btn.disabled = false;
    }
  }
  $('#aiBtn', root).onclick = () => runAi();

  // ------------------------------------------------------------ Rainier template fields
  const lines = (a) => (Array.isArray(a) ? a : []).join('\n');
  function renderRsFields() {
    const box = $('#rsFields', root);
    const t = p.template;
    const hazard = t === 'rs-hazard' || t === 'rs-watch';
    const fixed = t === 'rs-fixed', promo = t === 'rs-promo', tips = t === 'rs-tips';
    const keys = hazard ? photoKeys(p).slice(0, t === 'rs-hazard' ? 3 : 2) : fixed ? ['before', 'after'].filter((k) => p.photos[k]) : [];
    const tagHint = (k) => fixed ? (k === 'after' ? 'Fixed' : 'Found') : t === 'rs-watch' ? 'Real photo' : 'Open splice';
    box.innerHTML = `
      ${t !== 'rs-review' ? `<label class="field"><span>${t === 'rs-watch' ? 'Second headline line' : 'Subtitle'} <small>printed in yellow under the title</small></span>
        <input data-rk="subtitle" autocomplete="off" placeholder="${t === 'rs-watch' ? 'If you see this' : promo ? 'Charge at home overnight' : tips ? 'Optional' : 'On a new construction home'}" value="${esc(p.subtitle)}"></label>` : ''}
      ${t === 'rs-project' || t === 'rs-split' ? `<label class="field"><span>Sign-off <small>script line</small></span>
        <input data-rk="signoff" autocomplete="off" placeholder="Looking forward to the trim out!" value="${esc(p.signoff)}"></label>` : ''}
      <label class="field"><span>Header line <small>small text under the header title</small></span>
        <input data-rk="kicker" autocomplete="off" placeholder="${hazard ? 'See it. Know it. Stay safe.' : fixed ? 'Found it. Fixed it. Safe again.' : tips ? 'Stay safe. Stay powered.' : 'Optional'}" value="${esc(p.kicker)}"></label>
      ${promo || tips ? `<label class="field"><span>${promo ? 'Benefits' : 'Tips'} <small>one per line${tips ? ', numbered on the post' : ''}</small></span>
        <textarea data-rl="points" rows="4" placeholder="${promo ? 'Charge overnight at home' : 'Never overload outlets or power strips'}">${esc(lines(p.points))}</textarea></label>` : ''}
      ${keys.length ? `<h3 class="pane-h">Photo tags</h3><div class="mark-list">${keys.map((k, i) => `
        <div class="mark-row" data-mk="${esc(k)}">
          <img alt="" data-mimg="${esc(k)}">
          <div class="mark-fields">
            <input data-mf="label" placeholder="${tagHint(k)}" autocomplete="off" value="${esc(p.marks[k]?.label)}" aria-label="Tag for photo ${i + 1}">
            ${t === 'rs-hazard' ? `<input data-mf="caption" placeholder="One sentence about what's wrong" autocomplete="off" value="${esc(p.marks[k]?.caption)}" aria-label="Caption for photo ${i + 1}">` : ''}
          </div>
        </div>`).join('')}</div>` : ''}
      ${hazard || fixed ? `<label class="field"><span>${fixed ? 'What we found' : t === 'rs-hazard' ? 'The risks' : 'Potential risks'} <small>one per line</small></span>
        <textarea data-rl="risks" rows="4" placeholder="${fixed ? 'Outlet melted from a loose connection' : 'Shock and fire hazard'}">${esc(lines(p.risks))}</textarea></label>` : ''}
      ${t === 'rs-hazard' || fixed ? `<label class="field"><span>${fixed ? 'What we fixed' : 'The solution'} <small>one per line</small></span>
        <textarea data-rl="solutions" rows="4" placeholder="${fixed ? 'Replaced it with a new tamper-resistant outlet' : 'Install covers on all electrical boxes'}">${esc(lines(p.solutions))}</textarea></label>` : ''}
      ${hazard || promo || tips ? `<label class="field"><span>${promo ? 'Call to action <small>printed next to the phone number</small>' : 'Call-out box'}</span>
        <input data-rk="callout" autocomplete="off" placeholder="${promo ? 'Call us today' : tips ? 'Questions? Give us a call.' : 'If you see these issues, call a qualified electrician.'}" value="${esc(p.callout)}"></label>` : ''}
      ${t === 'rs-review' ? `
        <label class="field"><span>Customer review</span><textarea data-rv="text" rows="4" placeholder="Paste or type the review…">${esc(p.review.text)}</textarea></label>
        <div class="two">
          <label class="field"><span>Customer name</span><input data-rv="name" placeholder="Sarah M." value="${esc(p.review.name)}"></label>
          <label class="field"><span>Stars</span><select data-rv="stars">${[5, 4, 3, 2, 1].map((n) => `<option value="${n}" ${+p.review.stars === n ? 'selected' : ''}>${'★'.repeat(n)}</option>`).join('')}</select></label>
        </div>
        <label class="field"><span>Where it was posted</span><input data-rv="source" placeholder="Google" value="${esc(p.review.source)}"></label>` : ''}`;
    for (const k of keys) {
      const id = k.startsWith('x:') ? p.extras.find((x) => 'x:' + x.key === k)?.id : p.photos[k];
      imageFor(id).then((img) => { const el = $(`[data-mimg="${CSS.escape(k)}"]`, box); if (img && el) el.src = img.src; });
    }
  }
  $('#rsFields', root).addEventListener('input', (e) => {
    const el = e.target;
    if (el.dataset.rk) p[el.dataset.rk] = el.value;
    else if (el.dataset.rl) p[el.dataset.rl] = el.value.split('\n').map((x) => x.trim()).filter(Boolean);
    else if (el.dataset.rv) p.review[el.dataset.rv] = el.dataset.rv === 'stars' ? +el.value : el.value;
    else if (el.dataset.mf) {
      const k = el.closest('[data-mk]').dataset.mk;
      p.marks[k] = { ...(p.marks[k] || {}), [el.dataset.mf]: el.value };
    } else return;
    changed();
  });

  // ------------------------------------------------------------ design
  function syncDesign() {
    $$('[data-tpl]', root).forEach((b) => b.classList.toggle('on', b.dataset.tpl === p.template));
    syncTplStrip();
    $$('[data-size]', root).forEach((b) => b.classList.toggle('on', b.dataset.size === p.size));
    $$('[data-show]', root).forEach((i) => i.checked = !!p.show[i.dataset.show]);
    $$('[data-psize]', root).forEach((seg) => $$('[data-v]', seg).forEach((b) => b.classList.toggle('on', b.dataset.v === (p[seg.dataset.psize] || ''))));
    $('[data-size-row="logoSize"]', root).hidden = !p.show.logo;
  }
  // A stock headline follows the layout (Safety Tips → "Safety Tips"); one the owner typed is kept.
  const LAYOUT_HEADLINE = { 'rs-hazard': 'Hazard Spotlight', 'rs-watch': 'Hazard Spotlight', 'rs-fixed': 'Found & Fixed', 'rs-promo': 'Service Spotlight', 'rs-tips': 'Safety Tips', 'rs-review': 'Customer Review' };
  function setTemplate(id) {
    p.template = id;
    if (!p.headline || HEADLINE_TAGS.includes(p.headline)) {
      const own = LAYOUT_HEADLINE[p.template];
      p.headline = own || (!p.headline || Object.values(LAYOUT_HEADLINE).includes(p.headline) ? 'Project Spotlight' : p.headline);
      $('#fHeadline', root).value = p.headline;
    }
    syncDesign(); renderRsFields(); renderSlots(); changed();
  }
  $$('[data-tpl]', root).forEach((b) => b.onclick = () => setTemplate(b.dataset.tpl));

  // "Try another layout": the next layout that has the photos and the words it needs, so nothing shows placeholder text.
  const has = (a) => Array.isArray(a) && a.some((x) => String(x).trim());
  const LAYOUT_NEEDS = {
    'rs-hazard': () => has(p.risks), 'rs-watch': () => has(p.risks), 'rs-fixed': () => has(p.risks) || has(p.solutions),
    'rs-split': () => !!(p.photos.before && p.photos.after), 'rs-review': () => !!p.review.text.trim(),
    'rs-promo': () => has(p.points), 'rs-tips': () => has(p.points),
  };
  $('#nextLayout', root).onclick = () => {
    const ids = TEMPLATES.map((t) => t.id);
    const n = photoCount(p);
    const ok = ids.filter((id) => id === p.template || (fitsPhotos(templateById(id), n) && (LAYOUT_NEEDS[id] || (() => true))()));
    const next = ok[(ok.indexOf(p.template) + 1) % ok.length];
    if (!next || next === p.template) { toast('No other layout fits this post yet. Pick one in the Design tab.'); return; }
    const prev = p.template;
    setTemplate(next);
    toast(`Layout: ${templateById(next).label}`, { label: 'Undo', onClick: () => setTemplate(prev) });
  };

  // AI rewrites of the words on the graphic or the caption, with Undo.
  async function rewrite(target, style, btn) {
    if (!aiReady && !await aiAvailability()) { toast($('#aiNote', root).textContent.replace(/Open Settings$/, '').trim()); return; }
    if (target === 'post' && !p.title && !p.description && !has(p.points) && !has(p.risks)) { toast('Write something first, or let AI build the post.'); return; }
    const before = structuredClone(p);
    btn.disabled = true;
    const ov = busy(target === 'caption' ? 'Rewriting the caption…' : 'Rewriting the post…');
    try {
      await rewriteProject(p, client, target, style);
      refreshAll();
      changed();
      const undo = () => { for (const k of Object.keys(p)) delete p[k]; Object.assign(p, structuredClone(before)); refreshAll(); changed(); };
      toast(target === 'caption' ? 'Caption rewritten' : 'Post rewritten', { label: 'Undo', onClick: undo });
    } catch (err) { toast(err.message); } finally { ov.close(); btn.disabled = false; }
  }
  $$('[data-rw]', root).forEach((b) => b.onclick = () => rewrite('post', b.dataset.rw, b));
  $$('[data-rwc]', root).forEach((b) => b.onclick = () => rewrite('caption', b.dataset.rwc, b));
  $$('[data-size]', root).forEach((b) => b.onclick = () => { p.size = b.dataset.size; syncDesign(); changed(); thumbsLater(0); });
  $$('[data-psize]', root).forEach((seg) => seg.addEventListener('click', (e) => {
    const b = e.target.closest('[data-v]');
    if (!b) return;
    p[seg.dataset.psize] = b.dataset.v;
    syncDesign(); changed();
  }));
  $$('[data-show]', root).forEach((i) => i.onchange = () => { p.show[i.dataset.show] = i.checked; syncDesign(); changed(); });

  // Live template thumbnails (only while the Design tab is visible).
  const thumbCanvas = document.createElement('canvas');
  async function renderTemplateThumbs() {
    for (const b of $$('[data-tpl]', root)) {
      if (tab !== 'design' || !b.isConnected) return;
      await render(thumbCanvas, { ...p, template: b.dataset.tpl }, client);
      const c = $('canvas', b);
      const w = 180, h = Math.round((thumbCanvas.height * w) / thumbCanvas.width);
      if (c.width !== w) c.width = w;
      if (c.height !== h) c.height = h;
      const ctx = c.getContext('2d');
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(thumbCanvas, 0, 0, w, h);
    }
  }
  const thumbsDebounced = debounce(() => renderTemplateThumbs().catch(console.error), 700);
  function thumbsLater(ms) { if (ms === 0) { thumbsDebounced.cancel(); renderTemplateThumbs().catch(console.error); } else thumbsDebounced(); }

  // ------------------------------------------------------------ share / export
  const caption = () => p.caption || buildCaption(p, client);
  function refreshCaption() { const el = $('#fCaption', root); if (document.activeElement !== el) el.value = caption(); }
  $('#fCaption', root).oninput = (e) => { p.caption = e.target.value; changed({ redraw: false }); };
  $('#resetCaption', root).onclick = () => { p.caption = ''; refreshCaption(); changed({ redraw: false }); };
  $('#copyCaption', root).onclick = async () => {
    try { await navigator.clipboard.writeText(caption()); toast('Caption copied'); } catch { toast('Copy failed — select the text and copy manually'); }
  };

  const baseName = () => (p.title || 'rainier-spotlight').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'project';
  const buildFiles = async () => [new File([await renderBlob(p, client)], baseName() + '.jpg', { type: 'image/jpeg' })];
  // Feed (the post's own size if it's square or portrait), Story and Landscape.
  const allSizes = () => [...new Set([p.size === 'portrait' ? 'portrait' : 'square', 'story', 'landscape'])];
  const buildAllFiles = async () => {
    const out = [];
    for (const size of allSizes()) out.push(new File([await renderBlob({ ...p, size }, client)], `${baseName()}-${size}.jpg`, { type: 'image/jpeg' }));
    return out;
  };
  let allCache = { key: '', files: null };
  // Pre-render share files so the share sheet can open immediately on tap (iOS requires this).
  let shareCache = { key: '', files: null };
  const cacheKey = () => JSON.stringify([p, client.updated]);
  const prerender = debounce(async () => {
    if (!navigator.canShare) return;
    const key = cacheKey();
    if (shareCache.key === key) return;
    try { shareCache = { key, files: await buildFiles() }; } catch (e) { console.error(e); }
  }, 1200);

  async function download(files) {
    files ||= await buildFiles();
    for (const f of files) {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(f);
      a.download = f.name;
      document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
      await new Promise((r) => setTimeout(r, 350));
    }
  }

  async function share() {
    const text = caption();
    navigator.clipboard?.writeText(text).catch(() => {});
    const cached = shareCache.key === cacheKey() ? shareCache.files : null;
    const files = cached || await buildFiles();
    if (navigator.canShare && navigator.canShare({ files })) {
      try {
        await navigator.share({ files, title: p.title || 'Rainier Spotlight', text });
        nudgePosted();
      } catch (e) {
        if (e.name === 'NotAllowedError' && !cached) { shareCache = { key: cacheKey(), files }; toast('Ready — tap Share again'); }
        else if (e.name !== 'AbortError') toast('Sharing failed: ' + e.message);
      }
    } else {
      await download(files);
      toast('Image saved · caption copied');
    }
  }
  async function saveImages() {
    const files = shareCache.key === cacheKey() && shareCache.files;
    // On phones the share sheet's "Save Image" is the reliable way into the photo library.
    if (touchUI && navigator.canShare && files && navigator.canShare({ files })) {
      try { await navigator.share({ files }); return; } catch (e) { if (e.name === 'AbortError') return; }
    }
    await download(files || null);
    toast('Image saved');
  }
  getConfig().then((c) => { $('#driveCard', root).hidden = !isConnected(c); });
  $('#driveBtn', root).onclick = async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    try {
      const files = shareCache.key === cacheKey() ? shareCache.files : await buildFiles();
      const folderUrl = await saveGraphicsToDrive(files);
      toast('Saved to Google Drive', folderUrl ? { label: 'Open', onClick: () => window.open(folderUrl, '_blank', 'noopener') } : null);
    } catch (err) { toast(err.message); } finally { btn.disabled = false; }
  };
  $('#shareBtn', root).onclick = () => share().catch((e) => toast(e.message));
  $('#fullBtn', root).onclick = async () => {
    if (drawing) await new Promise((r) => setTimeout(r, 300));
    fullView(canvas, `${p.title || 'Preview'} · ${SIZES[p.size]?.label || ''}`).catch((e) => toast(e.message));
  };

  async function allFiles() {
    if (allCache.key === cacheKey()) return { files: allCache.files, cached: true };
    const ov = busy('Making every size…');
    try { allCache = { key: cacheKey(), files: await buildAllFiles() }; } finally { ov.close(); }
    return { files: allCache.files, cached: false };
  }
  $('#allShare', root).onclick = async () => {
    try {
      const text = caption();
      navigator.clipboard?.writeText(text).catch(() => {});
      const { files, cached } = await allFiles();
      if (navigator.canShare && navigator.canShare({ files })) {
        try { await navigator.share({ files, title: p.title || 'Rainier Spotlight', text }); nudgePosted(); }
        catch (e) {
          // iOS only opens the share sheet straight from a tap: the images are ready now, so a second tap works.
          if (e.name === 'NotAllowedError' && !cached) toast('Ready — tap Share all sizes again');
          else if (e.name !== 'AbortError') toast('Sharing failed: ' + e.message);
        }
      } else { await download(files); toast(`${files.length} images saved · caption copied`); }
    } catch (e) { toast(e.message); }
  };
  $('#allSave', root).onclick = async () => {
    try {
      const { files } = await allFiles();
      if (touchUI && navigator.canShare && navigator.canShare({ files })) {
        try { await navigator.share({ files }); return; } catch (e) { if (e.name === 'AbortError') return; }
      }
      await download(files);
      toast(`${files.length} images saved`);
    } catch (e) { toast(e.message); }
  };

  // Where the post went out: tap a network to mark it posted (today), tap again to clear it.
  function syncPosted() {
    p.posted ||= {};
    $$('[data-net]', root).forEach((b) => {
      const at = p.posted[b.dataset.net];
      b.classList.toggle('on', !!at);
      const label = NETWORKS.find(([k]) => k === b.dataset.net)[1];
      b.innerHTML = at ? `${icon('check')}${esc(label)} <small>${new Date(at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</small>` : esc(label);
    });
  }
  $$('[data-net]', root).forEach((b) => b.onclick = () => {
    p.posted ||= {};
    if (p.posted[b.dataset.net]) delete p.posted[b.dataset.net]; else p.posted[b.dataset.net] = Date.now();
    syncPosted();
  // After sharing, point at the "Posted to" chips (nothing is marked automatically: sharing isn't always posting).
  function nudgePosted() {
    if (Object.keys(p.posted || {}).length) return;
    showTab('share');
    const card = $('#postedCard', root);
    card.scrollIntoView({ behavior: 'smooth', block: 'center' });
    card.classList.add('nudge'); setTimeout(() => card.classList.remove('nudge'), 1800);
    toast('Shared. Tap where you posted it to keep track.');
  } changed({ redraw: false });
  });
  syncPosted();
  $('#saveBtn', root).onclick = () => saveImages().catch((e) => toast(e.message));

  // ------------------------------------------------------------ video
  p.video ||= { style: 'reveal', size: 'story' };
  let video = null;        // { blob, ext, instagramSafe, url, key }
  let videoAbort = null;
  const videoKey = () => JSON.stringify([p.photos, p.adjust, p.title, p.location, p.headline, p.template, p.show, p.logoSize, p.video, client.updated]);
  function syncVideoUI() {
    $$('[data-vstyle]', root).forEach((b) => b.classList.toggle('on', b.dataset.vstyle === p.video.style));
    $$('[data-vsize]', root).forEach((b) => b.classList.toggle('on', b.dataset.vsize === p.video.size));
    const stale = video && video.key !== videoKey();
    $('#vidMake span', root).textContent = video ? (stale ? 'Update video' : 'Remake video') : 'Make video';
    if (video) $('#vidNote', root).textContent = [
      stale ? 'You changed the post since this video was made — tap Update video.' : '',
      video.instagramSafe ? '' : 'This browser could only make a video format Instagram may not accept. For the best results, make it in Safari on iPhone or Chrome on Android.',
    ].filter(Boolean).join(' ');
  }
  $$('[data-vstyle]', root).forEach((b) => b.onclick = () => { p.video.style = b.dataset.vstyle; syncVideoUI(); changed({ redraw: false }); });
  $$('[data-vsize]', root).forEach((b) => b.onclick = () => { p.video.size = b.dataset.vsize; syncVideoUI(); changed({ redraw: false }); });

  $('#vidMake', root).onclick = async () => {
    if (!p.photos.before && !p.photos.after) { toast('Add a photo first.'); showTab('photos'); return; }
    const btn = $('#vidMake', root);
    btn.hidden = true;
    $('#vidProgress', root).hidden = false;
    $('#vidBar', root).style.width = '0%';
    videoAbort = new AbortController();
    const key = videoKey();
    try {
      const out = await makeVideo(p, client, {
        style: p.video.style, size: p.video.size, signal: videoAbort.signal,
        onProgress: (x) => { $('#vidBar', root).style.width = `${Math.round(x * 100)}%`; },
      });
      if (video?.url) URL.revokeObjectURL(video.url);
      video = { ...out, url: URL.createObjectURL(out.blob), key };
      const player = $('#vidPlayer', root);
      player.src = video.url;
      player.play().catch(() => {});
      $('#vidResult', root).hidden = false;
      toast(`Video ready — ${Math.round(out.duration)} seconds`);
    } catch (err) {
      if (err.name !== 'AbortError') toast('Could not make the video: ' + err.message);
    } finally {
      videoAbort = null;
      btn.hidden = false;
      $('#vidProgress', root).hidden = true;
      syncVideoUI();
    }
  };
  $('#vidCancel', root).onclick = () => videoAbort?.abort();
  const videoFile = () => new File([video.blob], baseName() + '-video.' + video.ext, { type: video.blob.type });
  $('#vidShare', root).onclick = async () => {
    if (!video) return;
    const text = caption();
    navigator.clipboard?.writeText(text).catch(() => {});
    const f = videoFile();
    if (navigator.canShare && navigator.canShare({ files: [f] })) {
      try { await navigator.share({ files: [f], title: p.title || 'Project Spotlight', text }); }
      catch (e) { if (e.name !== 'AbortError') toast('Sharing failed: ' + e.message); }
    } else { await download([f]); toast('Video saved · caption copied'); }
  };
  $('#vidSave', root).onclick = async () => {
    if (!video) return;
    const f = videoFile();
    if (touchUI && navigator.canShare && navigator.canShare({ files: [f] })) {
      try { await navigator.share({ files: [f] }); return; } catch (e) { if (e.name === 'AbortError') return; }
    }
    await download([f]);
    toast('Video saved');
  };

  // ------------------------------------------------------------ overflow menu
  $('#moreBtn').onclick = async () => {
    const v = await sheet({ title: p.title || 'Project', actions: [
      { label: 'Duplicate project', icon: 'copy', value: 'dup' },
      { label: 'Edit brand', icon: 'palette', value: 'brand' },
      { label: 'Delete project', icon: 'trash-2', danger: true, value: 'del' },
    ] });
    if (v === 'dup') {
      await save();
      const copy = structuredClone(p);
      Object.assign(copy, { id: crypto.randomUUID(), title: (p.title || 'Untitled') + ' (copy)', created: Date.now(), updated: Date.now(), posted: {} });
      await saveProject(copy);
      toast('Duplicated — now editing the copy');
      location.hash = '#/p/' + copy.id;
    }
    if (v === 'brand') location.hash = '#/brand';
    if (v === 'del' && await confirmSheet('Delete this project?', 'Its photos will be removed from this device.', 'Delete project')) {
      clearTimeout(saveTimer);
      persisted = false;
      p.title = ''; p.description = ''; p.photos = {};
      await deleteProject(id);
      location.hash = '#/';
    }
  };

  // ------------------------------------------------------------ init
  renderCatChips();
  renderLocChips();
  renderExtras();
  renderRsFields();
  syncDesign();
  showTab(autoAi ? 'details' : tab);
  await renderSlots();
  await redraw();
  status(persisted ? 'Saved on this device' : '');
  if (autoAi) {
    if (await aiAvailability()) runAi();
    else toast('Photos saved. Connect AI in Settings to fill in the post automatically.', { label: 'Settings', onClick: () => { location.hash = '#/settings'; } });
  } else aiAvailability();

  return async () => {
    document.body.classList.remove('typing');
    prerender.cancel(); thumbsDebounced.cancel(); saveWheel.cancel();
    videoAbort?.abort();
    if (video?.url) URL.revokeObjectURL(video.url);
    if (saveTimer) await save();
    collectGarbage().catch(() => {});
  };
}
