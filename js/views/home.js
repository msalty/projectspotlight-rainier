import { $, $$, esc, chrome, sheet, confirmSheet, toast } from '../ui.js';
import { icon } from '../icons.js';
import { state, loadAll, thumbFor, saveProject, deleteProject } from '../store.js';
import { mountSyncButton } from './syncbutton.js';
import { newPostFlow } from '../newpost.js';

// Filter and search survive leaving the screen and coming back.
let filter = 'all', query = '';
const NET_SHORT = { facebook: 'FB', instagram: 'IG', google: 'Google' };
const postedTo = (p) => Object.keys(NET_SHORT).filter((k) => p.posted?.[k]);
const FILTERS = [['all', 'All'], ['todo', 'To post'], ['posted', 'Posted']];
const matches = (p, q) => !q || [p.title, p.category, p.location, p.description, p.headline, p.series?.name]
  .some((v) => String(v || '').toLowerCase().includes(q));

export async function homeView(root) {
  await loadAll();
  chrome({ title: 'Projects', large: true, tab: 'projects' });
  mountSyncButton();
  const projects = [...state.projects].sort((a, b) => b.updated - a.updated);

  const welcome = !state.projects.length ? `
    <section class="welcome">
      <p class="eyebrow">Rainier Electric · Spotlight</p>
      <h2>Snap it. <span>AI builds the post.</span></h2>
      <ol class="steps">
        <li><span>1</span><div><b>Snap the job</b><small>A hazard you found, a before &amp; after, a finished job, or a screenshot of a review.</small></div></li>
        <li><span>2</span><div><b>AI decides everything</b><small>What the photos show, the layout, the headline, hazard tags, risks and fixes, and the caption.</small></div></li>
        <li><span>3</span><div><b>Share</b><small>Post the branded graphic to Facebook, Instagram or Google. Your photos are never altered.</small></div></li>
      </ol>
      <div class="welcome-actions">
        <button class="btn primary" data-newpost>${icon('camera')}New post</button>
        <a class="btn tonal" href="#/settings">${icon('wand-sparkles')}Connect AI</a>
      </div>
    </section>` : '';

  root.innerHTML = `
    ${welcome}
    ${projects.length ? `<div class="home-tools">
      <label class="search-box">${icon('search')}<input type="search" id="homeSearch" placeholder="Search posts" autocomplete="off" enterkeyhint="search" value="${esc(query)}" aria-label="Search posts"></label>
      <div class="chip-row tight" id="homeFilters"></div>
    </div>` : ''}
    <div class="project-grid" id="grid"></div>
    <p class="muted small home-none" id="homeNone" hidden></p>
    <button class="fab" data-newpost>${icon('camera')}<span>New post</span></button>`;

  $$('[data-newpost]', root).forEach((b) => b.onclick = () => newPostFlow().catch((e) => toast(e.message)));

  const counts = { all: projects.length, todo: projects.filter((p) => !postedTo(p).length).length, posted: projects.filter((p) => postedTo(p).length).length };
  function renderFilters() {
    const box = $('#homeFilters', root);
    if (!box) return;
    box.innerHTML = FILTERS.map(([k, l]) => `<button class="chip sm ${filter === k ? 'on' : ''}" data-filter="${k}">${l} <small>${counts[k]}</small></button>`).join('');
    $$('[data-filter]', box).forEach((b) => b.onclick = () => { filter = b.dataset.filter; renderFilters(); renderGrid(); });
  }
  const search = $('#homeSearch', root);
  if (search) search.oninput = () => { query = search.value; renderGrid(); };
  renderFilters();
  renderGrid();

  function renderGrid() {
    const q = query.trim().toLowerCase();
    const shown = projects.filter((p) => (filter === 'all' || (filter === 'posted') === !!postedTo(p).length) && matches(p, q));
    $('#grid', root).innerHTML = shown.map((p) => {
      const nets = postedTo(p);
      const series = p.series?.name ? `${p.series.name} ${p.series.n}/${p.series.of}` : '';
      return `<article class="project-card" data-id="${p.id}">
          <a href="#/p/${p.id}" class="card-link">
            <div class="thumb"><img class="thumb-bg" alt="" aria-hidden="true" decoding="async"><img class="thumb-fg" alt="" decoding="async">
              ${nets.length ? `<span class="posted-badge">${icon('check')}${esc(nets.map((k) => NET_SHORT[k]).join(' · '))}</span>` : ''}</div>
            <div class="card-body"><h3>${esc(p.title || 'Untitled project')}</h3>
            <p>${esc([series || p.category, new Date(p.updated).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })].filter(Boolean).join(' · '))}</p></div>
          </a>
          <button class="icon-btn card-more" aria-label="Project options">${icon('ellipsis-vertical')}</button>
        </article>`;
    }).join('');
    const none = $('#homeNone', root);
    none.hidden = shown.length || !projects.length;
    none.textContent = q ? `No posts match “${query.trim()}”.` : filter === 'posted' ? 'Nothing marked as posted yet. Mark posts in the Share tab.' : 'Everything has been posted. Nice work!';
    bindCards();
  }

  function bindCards() {
  for (const card of $$('.project-card', root)) {
    const p = state.projects.find((x) => x.id === card.dataset.id);
    // Every card uses the same 4:5 tile so the grid stays even; the full design is shown
    // uncropped, with a blurred copy of itself filling any leftover space.
    thumbFor(p).then((url) => {
      if (!url) return;
      for (const img of $$('.thumb img', card)) img.src = url;
      $('.thumb', card).classList.add('in');
    });
    $('.card-more', card).onclick = async () => {
      const choice = await sheet({ title: p.title || 'Untitled project', actions: [
        { label: 'Open', icon: 'pencil', value: 'open' },
        postedTo(p).length ? { label: 'Mark as not posted', icon: 'x', value: 'unpost' } : { label: 'Mark as posted', icon: 'badge-check', value: 'post' },
        { label: 'Duplicate', icon: 'copy', value: 'dup' },
        { label: 'Delete', icon: 'trash-2', danger: true, value: 'del' },
      ] });
      if (choice === 'open') location.hash = '#/p/' + p.id;
      if (choice === 'post' || choice === 'unpost') {
        let nets = [];
        if (choice === 'post') {
          nets = await sheet({ title: 'Where did you post it?', actions: [
            { label: 'Facebook and Instagram', icon: 'badge-check', value: ['facebook', 'instagram'], primary: true },
            { label: 'Facebook, Instagram and Google', icon: 'badge-check', value: ['facebook', 'instagram', 'google'] },
            { label: 'Facebook', value: ['facebook'] }, { label: 'Instagram', value: ['instagram'] }, { label: 'Google', value: ['google'] },
          ] });
          if (!nets) return;
        }
        p.posted = Object.fromEntries(nets.map((k) => [k, Date.now()]));
        await saveProject(p);
        toast(choice === 'post' ? 'Marked as posted' : 'Marked as not posted');
        homeView(root);
      }
      if (choice === 'dup') {
        const copy = structuredClone(p);
        Object.assign(copy, { id: crypto.randomUUID(), title: (p.title || 'Untitled') + ' (copy)', created: Date.now(), updated: Date.now() });
        copy.posted = {};
        await saveProject(copy);
        toast('Project duplicated');
        homeView(root);
      }
      if (choice === 'del' && await confirmSheet('Delete this project?', 'Its photos will be removed from this device.', 'Delete project')) {
        await deleteProject(p.id);
        toast('Project deleted');
        homeView(root);
      }
    };
  }
  }
}
