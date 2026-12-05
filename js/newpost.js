// "New post": snap or pick job photos, then let AI decide what they show and build the post.
// The photos are saved into a new project first, so nothing is lost if the AI can't be reached.
import { sheet, toast, pickFile, busy } from './ui.js';
import { saveProject, brandId } from './store.js';
import { newProject } from './presets.js';
import { storePhotos, planSeries, aiStatus } from './ai.js';
import { clientFor } from './store.js';
import { placeName } from './location.js';

const touchUI = matchMedia('(pointer: coarse)').matches;
const MAX = 8;

async function snapLoop() {
  const files = [];
  for (;;) {
    const f = await pickFile({ capture: true });
    if (f) files.push(f);
    if (!files.length) return files;
    if (files.length >= MAX) return files;
    const v = await sheet({
      title: `${files.length} photo${files.length === 1 ? '' : 's'} ready`,
      body: 'Add more angles or close-ups, or build the post now.',
      actions: [
        { label: 'Build the post', icon: 'wand-sparkles', value: 'done', primary: true },
        { label: 'Take another photo', icon: 'camera', value: 'more' },
      ],
    });
    if (v !== 'more') return files;
  }
}

export async function newPostFlow() {
  const choice = await sheet({
    title: 'New post',
    body: 'Snap or pick the job photos. AI works out whether it’s a hazard, a before & after, a finished job or a review, and builds the post.',
    actions: [
      ...(touchUI ? [{ label: 'Take photos', icon: 'camera', value: 'camera', primary: true }] : []),
      { label: touchUI ? 'Choose from library' : 'Choose photos', icon: 'images', value: 'library', primary: !touchUI },
      { label: 'Several posts from one job', icon: 'layers', value: 'series' },
      { label: 'Start a blank post', icon: 'layout-template', value: 'blank' },
    ],
  });
  if (!choice) return;
  if (choice === 'blank') { location.hash = '#/new'; return; }
  if (choice === 'series') return seriesFlow();
  const picked = choice === 'camera' ? await snapLoop() : await pickFile({ multiple: true });
  const files = (Array.isArray(picked) ? picked : picked ? [picked] : []).slice(0, MAX);
  if (!files.length) return;

  const ov = busy(`Saving ${files.length} photo${files.length === 1 ? '' : 's'}…`);
  try {
    const p = await photoProject(files, ov);
    ov.close();
    location.hash = `#/p/${p.id}?ai=1`;
  } catch (e) {
    ov.close();
    toast(e.message);
  }
}

// Saves the photos into a new project (first photo before, second after, the rest extras) and returns it.
async function photoProject(files, ov) {
  {
    const photos = await storePhotos(files);
    const p = newProject({ clientId: await brandId() });
    // Until the AI sorts them: first photo before, second after, the rest as extras.
    const [a, b, ...rest] = photos;
    p.photos = { before: a?.id || null, after: b?.id || null };
    p.photoMeta = { before: a?.meta, after: b?.meta };
    p.extras = rest.map((ph) => ({ key: crypto.randomUUID().slice(0, 8), id: ph.id, caption: '' }));
    p.extras.forEach((x, i) => { p.photoMeta['x:' + x.key] = rest[i].meta; });
    const gps = photos.find((ph) => ph.meta && ph.meta.lat != null);
    if (gps) {
      ov.set('Finding the town…');
      try { p.location = (await placeName(gps.meta.lat, gps.meta.lon)) || ''; gps.meta.place = p.location; } catch { /* offline */ }
    }
    p.updated = Date.now();
    await saveProject(p);
    return p;
  }
}

// One job, several posts: pick the job's photos and the AI plans 2-4 different posts, each saved as its own draft.
async function seriesFlow() {
  const st = await aiStatus().catch(() => null);
  if (!st || !st.provider) {
    toast('This needs AI. Connect Google Sync and your ChatGPT plan in Settings.', { label: 'Settings', onClick: () => { location.hash = '#/settings'; } });
    return;
  }
  const picked = await pickFile({ multiple: true });
  const files = (Array.isArray(picked) ? picked : picked ? [picked] : []).slice(0, MAX);
  if (!files.length) return;
  if (files.length < 2) { toast('Pick at least two photos from the job.'); return; }
  const ov = busy(`Saving ${files.length} photos…`);
  let base = null;
  try {
    // The photos are saved as one project first, so nothing is lost if the AI can't be reached.
    base = await photoProject(files, ov);
    const list = [base.photos.before, base.photos.after].filter(Boolean).map((id, i) => ({ id, meta: base.photoMeta[i ? 'after' : 'before'] }))
      .concat(base.extras.map((x) => ({ id: x.id, meta: base.photoMeta['x:' + x.key] })));
    const { series, posts } = await planSeries(list, clientFor(base), { location: base.location, onStep: ov.set });
    if (!posts.length) throw new Error('The AI didn’t find posts to make from these photos.');
    const now = Date.now();
    // Saved newest-first in reading order, so post 1 of the series is at the top of the list.
    for (const [i, p] of posts.entries()) {
      Object.assign(p, { id: i ? crypto.randomUUID() : base.id, clientId: base.clientId, created: now - i, updated: now - i });
      await saveProject(p);
    }
    ov.close();
    toast(`Built ${posts.length} posts${series.name ? ` for ${series.name}` : ''}. Check each one, then share them over the week.`);
    if (['', '#', '#/'].includes(location.hash)) window.dispatchEvent(new HashChangeEvent('hashchange')); // already home: redraw it
    else location.hash = '#/';
  } catch (e) {
    ov.close();
    if (base) { toast(e.message + ' Your photos are saved in a draft.'); location.hash = `#/p/${base.id}`; } else toast(e.message);
  }
}
