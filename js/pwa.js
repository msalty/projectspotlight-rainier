// Service worker registration, app updates and the install prompt (Android/desktop Chrome).
import { toast } from './ui.js';

export const VERSION = '6.2.0';

let deferred = null;
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferred = e; });
window.addEventListener('appinstalled', () => { deferred = null; });
export const installPrompt = () => deferred;

const UPDATED_FLAG = 'app-updated';
let updating = false;

export function registerServiceWorker() {
  if (sessionStorage.getItem(UPDATED_FLAG)) {
    sessionStorage.removeItem(UPDATED_FLAG);
    setTimeout(() => toast(`App updated · v${VERSION}`), 600);
  }
  if (!('serviceWorker' in navigator) || location.protocol === 'file:') return;
  const sw = navigator.serviceWorker;
  // A new version took over while the app was open (not the very first install): offer to reload.
  const hadController = !!sw.controller;
  sw.addEventListener('controllerchange', () => {
    if (!hadController || updating) return;
    toast('A new version of the app is ready', { label: 'Reload', onClick: () => updateApp() });
  });
  sw.register('./sw.js').then((reg) => {
    // An installed app can stay open in the background for days: look for a new version when it comes back.
    let last = Date.now();
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && Date.now() - last > 30 * 60_000) { last = Date.now(); reg.update().catch(() => {}); }
    });
  }).catch((e) => console.warn('Service worker failed', e));
}

// Waits for a newly found service worker (if any) to finish installing and take over.
function settled(reg) {
  const w = reg.installing || reg.waiting;
  if (!w) return Promise.resolve();
  return new Promise((resolve) => {
    const t = setTimeout(resolve, 15_000);
    w.addEventListener('statechange', () => { if (w.state === 'activated' || w.state === 'redundant') { clearTimeout(t); resolve(); } });
  });
}

// "Update now": fetch the newest service worker, re-download the app files past every cache, then reload.
export async function updateApp() {
  if (!navigator.onLine) throw new Error('You’re offline. Connect to the internet to update.');
  updating = true;
  try {
    const reg = 'serviceWorker' in navigator && location.protocol !== 'file:' ? await navigator.serviceWorker.getRegistration() : null;
    if (reg) {
      await reg.update();
      await settled(reg);
      const worker = navigator.serviceWorker.controller || reg.active;
      if (worker) {
        const res = await new Promise((resolve) => {
          const ch = new MessageChannel();
          const t = setTimeout(() => resolve({ ok: false, error: 'timed out' }), 30_000);
          ch.port1.onmessage = (e) => { clearTimeout(t); resolve(e.data); };
          worker.postMessage({ type: 'refresh' }, [ch.port2]);
        });
        if (!res.ok) throw new Error('Couldn’t download the update (' + res.error + '). Check your connection and try again.');
      }
    }
    sessionStorage.setItem(UPDATED_FLAG, '1');
    await new Promise((r) => setTimeout(r, 600)); // let an edit made a moment ago finish saving
    location.reload();
  } finally { updating = false; }
}
