// Entry point: hash router and app start-up.
import { $, toast } from './ui.js';
import { icon } from './icons.js';
import { state, brandId } from './store.js';
import { newProject } from './presets.js';
import { registerServiceWorker } from './pwa.js';
import { startAutoSync } from './sync.js';
import { homeView } from './views/home.js';
import { editorView } from './views/editor.js';
import { brandView } from './views/brand.js';
import { settingsView } from './views/settings.js';

const routes = [
  [/^\/?$/, homeView],
  [/^\/new$/, newProjectRoute],
  [/^\/p\/([\w-]+)$/, editorView],
  [/^\/brand$/, brandView],
  [/^\/settings$/, settingsView],
];

let cleanup = null;
let routing = Promise.resolve();

function route() {
  routing = routing.then(async () => {
    if (cleanup) { try { await cleanup(); } catch (e) { console.error(e); } cleanup = null; }
    const [path, query = ''] = (location.hash.slice(1) || '/').split('?');
    const root = $('#view');
    for (const [re, view] of routes) {
      const m = path.match(re);
      if (!m) continue;
      root.className = 'view view-' + view.name.replace('View', '').replace('Route', '').toLowerCase();
      root.innerHTML = '';
      window.scrollTo(0, 0);
      try {
        cleanup = (await view(root, ...m.slice(1), query)) || null;
      } catch (e) {
        console.error(e);
        root.innerHTML = `<div class="empty">${icon('circle-alert')}<h3>Something went wrong</h3><p>${String(e.message || e)}</p><a class="btn tonal" href="#/">Back to projects</a></div>`;
      }
      return;
    }
    location.replace('#/');
  });
}

// Creates an unsaved project and opens it; it is stored on the first real edit.
async function newProjectRoute() {
  state.pendingProject = newProject({ clientId: await brandId() });
  location.replace('#/p/' + state.pendingProject.id);
}

window.addEventListener('hashchange', route);
// Another device changed something: refresh list screens (the editor keeps what you're typing).
window.addEventListener('ps:remote-change', () => {
  const path = (location.hash.slice(1) || '/').split('?')[0];
  if (/^\/?$|^\/brand$|^\/settings$/.test(path)) route();
});
// Turn off the browser's pinch-zoom. iOS Safari ignores user-scalable=no, so its gesture events are cancelled
// too; two-finger gestures on the photo preview and the full-screen view are handled by the app itself.
for (const t of ['gesturestart', 'gesturechange', 'gestureend']) document.addEventListener(t, (e) => e.preventDefault(), { passive: false });
document.addEventListener('touchmove', (e) => {
  if (e.touches.length > 1 && !e.target.closest('canvas, .fullview-stage')) e.preventDefault();
}, { passive: false });

window.addEventListener('unhandledrejection', (e) => { console.error(e.reason); toast('Error: ' + (e.reason?.message || e.reason)); });

(async () => {
  route();
  registerServiceWorker();
  startAutoSync().catch(console.error);
  document.documentElement.classList.add('ready');
})();
