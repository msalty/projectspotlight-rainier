import { $, $$, esc, chrome, sheet, confirmSheet, toast } from '../ui.js';
import { icon } from '../icons.js';
import { state, loadAll, clientFor, thumbFor, saveProject, deleteProject, brandLabel } from '../store.js';
import { mountSyncButton } from './syncbutton.js';
import { newPostFlow } from '../newpost.js';

let filter = 'all';

export async function homeView(root) {
  await loadAll();
  chrome({ title: 'Projects', large: true, tab: 'projects' });
  mountSyncButton();
  if (filter !== 'all' && !state.clients.some((c) => c.id === filter)) filter = 'all';
  const projects = state.projects
    .filter((p) => filter === 'all' || p.clientId === filter)
    .sort((a, b) => b.updated - a.updated);

  const welcome = !state.projects.length ? `
    <section class="welcome">
      <p class="eyebrow">Rainier Electric · Spotlight</p>
      <h2>Snap it. AI builds the post.</h2>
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

  const chips = state.clients.length > 1 ? `
    <div class="chip-row" role="tablist" aria-label="Filter by brand">
      <button class="chip ${filter === 'all' ? 'on' : ''}" data-filter="all">All</button>
      ${state.clients.map((c) => `<button class="chip ${filter === c.id ? 'on' : ''}" data-filter="${c.id}"><i class="dot" style="background:${esc(c.accent)}"></i>${esc(brandLabel(c))}</button>`).join('')}
    </div>` : '';

  root.innerHTML = `
    ${welcome}${chips}
    <div class="project-grid" id="grid">
      ${projects.map((p) => {
        const c = clientFor(p);
        return `<article class="project-card" data-id="${p.id}">
          <a href="#/p/${p.id}" class="card-link">
            <div class="thumb"><img class="thumb-bg" alt="" aria-hidden="true" decoding="async"><img class="thumb-fg" alt="" decoding="async"></div>
            <div class="card-body"><h3>${esc(p.title || 'Untitled project')}</h3>
            <p>${esc([state.clients.length > 1 ? brandLabel(c) : p.category, new Date(p.updated).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })].filter(Boolean).join(' · '))}</p></div>
          </a>
          <button class="icon-btn card-more" aria-label="Project options">${icon('ellipsis-vertical')}</button>
        </article>`;
      }).join('')}
    </div>
    ${state.projects.length && !projects.length ? `<p class="muted center pad">No projects for this brand yet.</p>` : ''}
    <button class="fab" data-newpost>${icon('camera')}<span>New post</span></button>`;

  $$('[data-newpost]', root).forEach((b) => b.onclick = () => newPostFlow().catch((e) => toast(e.message)));

  $$('[data-filter]', root).forEach((b) => b.onclick = () => { filter = b.dataset.filter; homeView(root); });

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
        { label: 'Duplicate', icon: 'copy', value: 'dup' },
        { label: 'Delete', icon: 'trash-2', danger: true, value: 'del' },
      ] });
      if (choice === 'open') location.hash = '#/p/' + p.id;
      if (choice === 'dup') {
        const copy = structuredClone(p);
        Object.assign(copy, { id: crypto.randomUUID(), title: (p.title || 'Untitled') + ' (copy)', created: Date.now(), updated: Date.now() });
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
