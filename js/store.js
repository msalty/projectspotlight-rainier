// In-memory cache of records over IndexedDB, plus thumbnail generation.
import { db, collectGarbage } from './db.js';
import { newClient, RAINIER_BRAND } from './presets.js';
import { render } from './render.js';
import { scheduleSync, recordDeletion } from './sync.js';

export const state = { clients: [], projects: [], pendingProject: null };

export async function loadAll() {
  [state.clients, state.projects] = await Promise.all([db.all('clients'), db.all('projects')]);
  return state;
}

// The app has one brand: Rainier Electric. It is stored as a "clients" record for sync. If older
// data holds more than one, the one most posts use (then the most recently edited) is the brand.
const PLACEHOLDER = newClient({ id: '_none', name: '' });
export function brand() {
  if (!state.clients.length) return PLACEHOLDER;
  const uses = (c) => state.projects.filter((p) => p.clientId === c.id).length;
  return [...state.clients].sort((a, b) => uses(b) - uses(a) || b.updated - a.updated)[0];
}
// Every post is drawn with the brand.
export const clientFor = () => brand();

// A brand set up for Rainier Electric, with the bundled Bolt R logo (transparent PNG).
export async function rainierClient(overrides = {}) {
  let logo = null;
  try {
    const res = await fetch('./icons/logos/rainier-mark.png');
    if (res.ok) logo = await db.putBlob(await res.blob());
  } catch { /* offline before the logo was cached: the brand works without it */ }
  return newClient({ ...RAINIER_BRAND, logo, ...overrides });
}

// The brand's id, creating the Rainier Electric brand on first use.
export async function brandId() {
  await loadAll();
  if (state.clients.length) return brand().id;
  const c = await rainierClient();
  await saveClient(c);
  return c.id;
}

export async function saveProject(p) {
  await db.put('projects', p);
  const i = state.projects.findIndex((x) => x.id === p.id);
  if (i >= 0) state.projects[i] = p; else state.projects.push(p);
  scheduleSync();
}

export async function saveClient(c) {
  c.updated = Date.now();
  await db.put('clients', c);
  const i = state.clients.findIndex((x) => x.id === c.id);
  if (i >= 0) state.clients[i] = c; else state.clients.push(c);
  scheduleSync();
}

export async function deleteProject(id) {
  await db.del('projects', id);
  state.projects = state.projects.filter((p) => p.id !== id);
  recordDeletion('project', id);
  collectGarbage().catch(console.error);
}

export async function deleteClient(id) {
  await db.del('clients', id);
  state.clients = state.clients.filter((c) => c.id !== id);
  recordDeletion('client', id);
  collectGarbage().catch(console.error);
}

// Rendered design thumbnails keyed by project+client revision.
const thumbs = new Map();
let queue = Promise.resolve();
export function thumbFor(p, width = 480) {
  const c = clientFor(p);
  const key = `${p.id}:${p.updated}:${c.id}:${c.updated}:${width}`;
  if (!thumbs.has(key)) {
    const job = queue.then(async () => {
      const full = document.createElement('canvas');
      await render(full, p, c);
      const t = document.createElement('canvas');
      t.width = width;
      t.height = Math.round((full.height * width) / full.width);
      const ctx = t.getContext('2d');
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(full, 0, 0, t.width, t.height);
      const blob = await new Promise((r) => t.toBlob(r, 'image/jpeg', 0.82));
      return URL.createObjectURL(blob);
    }).catch((e) => { console.error(e); return ''; });
    queue = job;
    thumbs.set(key, job);
  }
  return thumbs.get(key);
}
