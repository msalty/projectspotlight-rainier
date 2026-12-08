// Offline support. App code is network-first (always fresh when online, cached copy when
// offline) so a new deploy is picked up on the next launch; fonts and icons are cache-first.
// Cache Storage is shared by every app on the origin, so the cache name is namespaced by this
// app's directory and we only ever read from, or delete, our own caches.
const SCOPE = new URL('./', self.location);
const CACHE_NS = 'project-spotlight:' + SCOPE.pathname + '|'; // trailing "|" stops "/" matching "/app/"
const CACHE = CACHE_NS + 'v25';
const LEGACY = /^project-spotlight-v\d+$/; // un-namespaced names used up to v11
const ours = (k) => k !== CACHE && (k.startsWith(CACHE_NS) || LEGACY.test(k));
const match = (req, opts) => caches.open(CACHE).then((c) => c.match(req, opts));
const SHELL = [
  './', './index.html', './css/app.css', './manifest.webmanifest',
  './js/app.js', './js/ui.js', './js/pwa.js', './js/db.js', './js/store.js', './js/images.js',
  './js/render.js', './js/presets.js', './js/icons.js', './js/icons-data.js', './js/caption.js', './js/sync.js', './js/location.js', './js/video.js', './js/ai.js', './js/newpost.js',
  './js/views/home.js', './js/views/editor.js', './js/views/brand.js', './js/views/settings.js', './js/views/syncbutton.js',
  './vendor/exifr-lite.mjs', './vendor/mp4-muxer.mjs',
  './fonts/inter-400.woff2', './fonts/inter-600.woff2', './fonts/inter-800.woff2',
  './fonts/barlow-condensed-800i.woff2', './fonts/barlow-condensed-600i.woff2', './fonts/kaushan-script.woff2', './icons/logos/rainier-mark.png',
  './icons/favicon-32.png', './icons/favicon-64.png', './icons/icon-192.png', './icons/icon-512.png', './icons/apple-touch-icon.png',
];

self.addEventListener('install', (e) => {
  self.skipWaiting();
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' })))));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(Promise.all([
    self.clients.claim(),
    caches.keys().then((keys) => Promise.all(keys.filter(ours).map((k) => caches.delete(k)))),
  ]));
});

// "Update now" in Settings: re-download the whole app shell, bypassing every cache, and drop other
// cached files (logos, extra icons) so they are fetched fresh the next time they're used.
self.addEventListener('message', (e) => {
  if (e.data?.type !== 'refresh') return;
  const reply = (msg) => e.ports[0]?.postMessage(msg);
  e.waitUntil(caches.open(CACHE).then(async (c) => {
    await c.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' })));
    const keep = new Set(SHELL.map((u) => new URL(u, SCOPE).href));
    for (const req of await c.keys()) if (!keep.has(req.url.split('?')[0])) await c.delete(req);
    reply({ ok: true, cache: CACHE });
  }).catch((err) => reply({ ok: false, error: String(err && err.message || err) })));
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin) return;
  const cacheFirst = /\/(fonts|icons|vendor)\//.test(url.pathname);
  if (cacheFirst) {
    e.respondWith(match(req).then((hit) => hit || fetch(req).then((res) => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
      return res;
    })));
    return;
  }
  e.respondWith(fetch(req, { cache: 'no-cache' }).then((res) => {
    if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
    return res;
  }).catch(() => match(req, { ignoreSearch: true })
    .then((hit) => hit || (req.mode === 'navigate' ? match('./index.html') : Response.error()))));
});
