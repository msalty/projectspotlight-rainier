// "New post": snap or pick job photos, then let AI decide what they show and build the post.
// The photos are saved into a new project first, so nothing is lost if the AI can't be reached.
import { sheet, toast, pickFile, busy } from './ui.js';
import { saveProject, defaultClientId } from './store.js';
import { newProject } from './presets.js';
import { storePhotos } from './ai.js';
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
      { label: 'Start a blank post', icon: 'layout-template', value: 'blank' },
    ],
  });
  if (!choice) return;
  if (choice === 'blank') { location.hash = '#/new'; return; }
  const picked = choice === 'camera' ? await snapLoop() : await pickFile({ multiple: true });
  const files = (Array.isArray(picked) ? picked : picked ? [picked] : []).slice(0, MAX);
  if (!files.length) return;

  const ov = busy(`Saving ${files.length} photo${files.length === 1 ? '' : 's'}…`);
  try {
    const photos = await storePhotos(files);
    const p = newProject({ clientId: await defaultClientId() });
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
    ov.close();
    location.hash = `#/p/${p.id}?ai=1`;
  } catch (e) {
    ov.close();
    toast(e.message);
  }
}
