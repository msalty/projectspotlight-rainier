// "Snap it and let AI decide": sends the photos to the Google script (google/Code.gs), which asks the
// AI — the owner's ChatGPT plan, or an API key — what kind of post they make and to write every word.
// The answer is mapped onto a project: photo slots, template, headline, hazard tags, risks, review…
// Photos are never altered; only the text and layout choices come from the AI.
import { serverCall, getConfig, isConnected } from './sync.js';
import { aiImageData, prepareImage } from './images.js';
import { photoMeta } from './location.js';
import { composeCaption, buildCaption } from './caption.js';
import { newProject } from './presets.js';
import { db } from './db.js';
import { templateById, fitsPhotos } from './render.js';

export const POST_KINDS = [
  ['', 'Let AI decide'],
  ['hazard', 'Hazard'],
  ['before_after', 'Before & after'],
  ['fixed', 'Found & fixed'],
  ['project', 'Finished job'],
  ['in_progress', 'In progress'],
  ['promo', 'Service promo'],
  ['tips', 'Safety tips'],
  ['review', 'Review'],
];

const TEMPLATE_FOR = {
  hazard: 'rs-hazard', before_after: 'rs-split', fixed: 'rs-fixed', project: 'rs-project', in_progress: 'rs-project',
  promo: 'rs-promo', tips: 'rs-tips', review: 'rs-review', other: 'rs-project',
};
const HEADLINE_FOR = { hazard: 'Hazard Spotlight', fixed: 'Found & Fixed', promo: 'Service Spotlight', tips: 'Safety Tips', review: 'Customer Review' };
const MAX_PHOTOS = 8;

let statusCache = null;
// What the script reports about AI: { provider, chatgpt: { connected, plan, email }, model, usageUrl }.
export async function aiStatus({ fresh = false } = {}) {
  const cfg = await getConfig();
  if (!isConnected(cfg)) return { off: 'google' };
  if (!fresh && statusCache && Date.now() - statusCache.at < 60_000) return statusCache.value;
  let value;
  try { value = await serverCall('aiStatus', {}); } catch (e) {
    // A script deployed before AI support answers "Unknown action: aiStatus".
    if (/unknown action/i.test(e.message)) return { off: 'outdated' };
    throw e;
  }
  statusCache = { at: Date.now(), value };
  return value;
}

// The Code.gs that ships with this copy of the app, so the script always matches the app version.
export async function scriptSource() {
  const res = await fetch('./google/Code.gs', { cache: 'no-cache' });
  if (!res.ok) throw new Error('Couldn’t load the script code (' + res.status + ').');
  return res.text();
}
export const forgetAiStatus = () => { statusCache = null; };

// Photo blob ids of a project in upload/display order: before, after, then extras.
export function projectPhotos(p) {
  const list = [];
  if (p.photos.before) list.push({ id: p.photos.before, meta: p.photoMeta?.before });
  if (p.photos.after) list.push({ id: p.photos.after, meta: p.photoMeta?.after });
  for (const x of p.extras || []) list.push({ id: x.id, meta: p.photoMeta?.['x:' + x.key] });
  return list;
}

// Asks the AI about the photos and rewrites the project in place. Returns { provider, model, kind }.
export async function analyzeProject(p, client, { notes = '', kind = '', photos = null, onStep } = {}) {
  const list = (photos || projectPhotos(p)).slice(0, MAX_PHOTOS);
  if (!list.length && !notes.trim()) throw new Error('Add a photo first.');
  onStep?.('Preparing photos…');
  const images = [];
  for (const ph of list) {
    const data = await aiImageData(ph.id, 1280);
    if (data) images.push({ mime: 'image/jpeg', data });
  }
  onStep?.('Looking at your photos…');
  const res = await serverCall('aiAnalyze', {
    images, notes, kind,
    client: { name: client.name, serviceArea: client.serviceArea },
    project: { location: p.location },
  });
  onStep?.('Designing the post…');
  applyAnalysis(p, res.result || {}, list, client);
  return { provider: res.provider, model: res.model, kind: p.kind };
}

// Features added after the first AI release need the updated Code.gs; say so instead of "Unknown action".
async function newerCall(action, body) {
  try { return await serverCall(action, body); } catch (e) {
    if (/unknown action/i.test(e.message)) throw new Error('This needs the newest Google script. Paste the new Code.gs and deploy a new version (Settings → AI).');
    throw e;
  }
}

// Rewrites the words on the graphic (target 'post') or the caption ('caption') in place.
// style: 'shorter' | 'punchier' | 'angle'. No photos are sent, so it is quick.
export async function rewriteProject(p, client, target, style) {
  const res = await newerCall('aiRewrite', {
    target, style, notes: p.notes || '',
    post: {
      kind: p.kind, template: p.template, title: p.title, subtitle: p.subtitle, description: p.description, signoff: p.signoff,
      callout: p.callout, risks: p.risks, solutions: p.solutions, points: p.points, caption: p.caption || buildCaption(p, client),
    },
    client: { name: client.name, serviceArea: client.serviceArea },
    project: { location: p.location },
  });
  const r = res.result || {};
  if (target === 'caption') {
    if (clean(r.caption)) p.caption = composeCaption({ caption: r.caption, hashtags: r.hashtags }, client);
    return;
  }
  // Only fields the post already uses are replaced, so a rewrite never adds text to an empty spot.
  for (const k of ['title', 'subtitle', 'description', 'signoff', 'callout']) if (clean(p[k]) && clean(r[k])) p[k] = clean(r[k]);
  for (const k of ['risks', 'solutions', 'points']) if (listOf(p[k]).length && listOf(r[k]).length) p[k] = listOf(r[k]);
}

// One job, several posts: the AI plans 2-4 different posts from one job's photos.
// `list` is [{ id, meta }]. Returns { series, posts: [project] } with each project built from its share of the photos.
export async function planSeries(list, client, { notes = '', location = '', onStep } = {}) {
  list = list.slice(0, MAX_PHOTOS);
  onStep?.('Preparing photos…');
  const images = [];
  for (const ph of list) images.push({ mime: 'image/jpeg', data: await aiImageData(ph.id, 1280) });
  onStep?.('Planning the posts…');
  const res = await newerCall('aiSeries', { images, notes, client: { name: client.name, serviceArea: client.serviceArea }, project: { location } });
  const out = res.result || {};
  const series = { id: crypto.randomUUID().slice(0, 8), name: clean(out.series) };
  const plans = (Array.isArray(out.posts) ? out.posts : []).slice(0, 4);
  const chosen = (r) => {
    const seen = new Set();
    return (Array.isArray(r.photos) ? r.photos : []).filter((ph) => ph.role !== 'skip' && list[Number(ph.n) - 1] && !seen.has(+ph.n) && seen.add(+ph.n));
  };
  // Photos no post uses stay attached (not shown) to the first post, so none are lost.
  const used = new Set(plans.flatMap((r) => chosen(r).map((ph) => +ph.n)));
  const unused = list.filter((_, i) => !used.has(i + 1));
  const posts = plans.map((r, i, all) => {
    // Each post keeps only the photos the AI chose for it, renumbered for that post.
    const mine = chosen(r);
    let sub = mine.length || r.template === 'rs-tips' ? mine.map((ph) => list[ph.n - 1]) : list;
    if (i === 0 && sub !== list) sub = sub.concat(unused);
    const photos = mine.length ? mine.map((ph, k) => ({ ...ph, n: k + 1 })) : r.photos;
    return applyAnalysis(newProject({ location, notes, series: { ...series, n: i + 1, of: all.length } }), { ...r, photos }, sub, client);
  });
  return { series, posts };
}

const clean = (s) => String(s ?? '').trim();
const listOf = (a) => (Array.isArray(a) ? a : []).map(clean).filter(Boolean).slice(0, 5);

// Maps the AI result onto the project. `list` is the photos in the order they were sent (Photo 1…n).
export function applyAnalysis(p, r, list, client) {
  const kind = TEMPLATE_FOR[r.kind] ? r.kind : 'project';
  let template = r.template && templateById(r.template).id === r.template ? r.template : TEMPLATE_FOR[kind];
  // Never a layout that needs more photos than there are (e.g. Before & After from a single photo).
  const fits = (id) => fitsPhotos(templateById(id), list.length);
  if (!fits(template)) template = [TEMPLATE_FOR[kind], 'rs-project'].find(fits);

  // Photo order as the AI wants them shown; anything it left out goes to the end.
  const seen = new Set();
  const order = [];
  for (const ph of Array.isArray(r.photos) ? r.photos : []) {
    const i = Number(ph.n) - 1;
    if (i >= 0 && i < list.length && !seen.has(i)) { seen.add(i); order.push({ i, role: ph.role || 'detail', label: clean(ph.label), caption: clean(ph.caption) }); }
  }
  list.forEach((_, i) => { if (!seen.has(i)) order.push({ i, role: 'skip', label: '', caption: '' }); });

  const take = (pred) => { const k = order.findIndex((o) => !o.used && pred(o)); if (k < 0) return null; order[k].used = true; return order[k]; };
  const shown = (o) => o.role !== 'skip' && o.role !== 'review';
  let before = null, after = null;
  const lead = [];
  if (template === 'rs-split' || template === 'rs-fixed') {
    before = take((o) => o.role === 'before' || o.role === 'hazard') || take(shown);
    after = take((o) => o.role === 'after') || take(shown);
  } else if (template === 'rs-promo' || template === 'rs-tips') {
    after = take((o) => o.role === 'main') || take(shown) || (template === 'rs-promo' ? take(() => true) : null);
  } else if (template === 'rs-hazard' || template === 'rs-watch') {
    const max = template === 'rs-hazard' ? 3 : 2;
    const picks = [];
    while (picks.length < max) { const o = take((x) => x.role === 'hazard') || (picks.length ? null : take(shown) || take(() => true)); if (!o) break; picks.push(o); }
    while (picks.length < Math.min(max, 2)) { const o = take(shown); if (!o) break; picks.push(o); }
    [before, after] = picks;
    lead.push(...picks.slice(2)); // a third hazard photo is the first extra
  } else if (template === 'rs-review') {
    after = take((o) => o.role !== 'review' && o.role !== 'skip');
  } else {
    after = take((o) => o.role === 'main') || take(shown) || take(() => true); // the main photo is never left empty
    before = take((o) => o.role === 'detail') || take(shown);
  }

  const meta = {};
  const marks = {};
  const extras = [];
  const prevExtras = new Map((p.extras || []).map((x) => [x.id, x]));
  const place = (o, slot) => {
    const ph = list[o.i];
    if (ph.meta) meta[slot] = ph.meta;
    if (o.label || o.caption) marks[slot] = { label: o.label, caption: o.caption };
  };
  if (before) place(before, 'before');
  if (after) place(after, 'after');
  for (const o of [...lead, ...order.filter((x) => !x.used)]) {
    const ph = list[o.i];
    const old = prevExtras.get(ph.id);
    const x = { key: old?.key || crypto.randomUUID().slice(0, 8), id: ph.id, caption: o.caption || old?.caption || '' };
    extras.push(x);
    place(o, 'x:' + x.key);
  }

  // Keep positioning for photos that stayed in the same slot.
  const adjust = {};
  const oldSlotOf = new Map();
  if (p.photos.before) oldSlotOf.set(p.photos.before, 'before');
  if (p.photos.after) oldSlotOf.set(p.photos.after, 'after');
  for (const x of p.extras || []) oldSlotOf.set(x.id, 'x:' + x.key);
  const newSlots = { before: before && list[before.i].id, after: after && list[after.i].id };
  for (const x of extras) newSlots['x:' + x.key] = x.id;
  for (const [slot, id] of Object.entries(newSlots)) {
    if (id && oldSlotOf.get(id) === slot && p.adjust?.[slot]) adjust[slot] = p.adjust[slot];
  }

  const review = r.review || {};
  Object.assign(p, {
    kind,
    template,
    photos: { before: newSlots.before || null, after: newSlots.after || null },
    extras,
    marks,
    adjust,
    photoMeta: meta,
    headline: clean(r.headline) || HEADLINE_FOR[kind] || 'Project Spotlight',
    kicker: clean(r.kicker),
    title: clean(r.title) || p.title,
    subtitle: clean(r.subtitle),
    description: clean(r.description),
    signoff: clean(r.signoff),
    category: clean(r.category) || p.category,
    risks: listOf(r.risks),
    solutions: listOf(r.solutions),
    points: listOf(r.points),
    callout: clean(r.callout),
    review: {
      text: clean(review.text), name: clean(review.name),
      stars: Math.max(1, Math.min(5, Math.round(Number(review.stars) || 5))), source: clean(review.source),
    },
    caption: composeCaption({ caption: r.caption, hashtags: r.hashtags }, client),
  });
  return p;
}

// Stores picked files as photo blobs, ready for a new project. Returns [{ id, meta }].
export async function storePhotos(files) {
  const out = [];
  for (const file of files.slice(0, MAX_PHOTOS)) {
    const [blob, meta] = await Promise.all([prepareImage(file), photoMeta(file).catch(() => ({}))]);
    out.push({ id: await db.putBlob(blob), meta });
  }
  return out;
}

// ---------------------------------------------------------------- Sign in with ChatGPT (browser half)
// The script holds the tokens; the browser only creates the PKCE verifier, state and nonce, opens
// OpenAI's sign-in page, and hands the returned code to the script.
const PENDING = 'siwc-pending';
const b64url = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const random = (n = 32) => b64url(crypto.getRandomValues(new Uint8Array(n)));

export async function startChatgptSignIn() {
  const s = await serverCall('chatgptStart', {});
  const verifier = random(48);
  const challenge = b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
  const state = random(24), nonce = random(24);
  const fresh = !s.clientId;
  const q = new URLSearchParams({
    client_id: fresh ? 'dynamic_agent_client' : s.clientId,
    response_type: 'code',
    redirect_uri: s.redirectUri,
    scope: s.scope,
    resource: s.resource,
    state, nonce,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    ext_agent_host_id: s.hostId,
  });
  if (fresh) q.set('agent_name_hint', s.agentName);
  if (!fresh && s.loginHint) q.set('login_hint', s.loginHint);
  const status = await aiStatus({ fresh: true }).catch(() => null);
  if (!fresh && status?.chatgpt && !status.chatgpt.plan) q.set('prompt', 'consent'); // re-ask for plan permission after a decline
  await db.setMeta(PENDING, { state, nonce, verifier, clientId: fresh ? '' : s.clientId, redirectUri: s.redirectUri, at: Date.now() });
  return `${s.authorize}?${q}`;
}

export async function hasPendingSignIn() {
  const p = await db.getMeta(PENDING);
  return !!(p && Date.now() - p.at < 30 * 60_000);
}

// `pasted` is the address the browser ended up on (http://127.0.0.1:1455/auth/callback?code=…).
export async function finishChatgptSignIn(pasted) {
  const pending = await db.getMeta(PENDING);
  if (!pending) throw new Error('Start with “Continue with ChatGPT” first.');
  let url;
  try { url = new URL(String(pasted).trim()); } catch { throw new Error('Paste the whole address from the browser bar — it starts with http://127.0.0.1'); }
  const q = url.searchParams;
  if (q.get('state') !== pending.state) throw new Error('That address is from a different sign-in attempt. Tap “Continue with ChatGPT” again.');
  if (q.get('error')) {
    await db.setMeta(PENDING, null);
    throw new Error(q.get('error') === 'access_denied' ? 'Sign-in was cancelled, or ChatGPT plan use was not allowed.' : 'ChatGPT sign-in failed: ' + (q.get('error_description') || q.get('error')));
  }
  const issued = q.get('client_id') || '';
  if (pending.clientId && issued && issued !== pending.clientId) throw new Error('That sign-in returned a different app registration. Tap “Continue with ChatGPT” again.');
  const clientId = pending.clientId || issued;
  if (!clientId) throw new Error('The sign-in didn’t finish registering the app. Tap “Continue with ChatGPT” again.');
  if (!q.get('code')) throw new Error('No sign-in code in that address. Copy the full address and try again.');
  const res = await serverCall('chatgptFinish', { code: q.get('code'), verifier: pending.verifier, nonce: pending.nonce, clientId, redirectUri: pending.redirectUri });
  await db.setMeta(PENDING, null);
  forgetAiStatus();
  return res;
}
