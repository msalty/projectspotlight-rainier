import { $, $$, esc, chrome, toast, confirmSheet, pickFile, sheet } from '../ui.js';
import { icon } from '../icons.js';
import { db } from '../db.js';
import { state, loadAll } from '../store.js';
import { blobToDataURL, dataURLToBlob } from '../images.js';
import { VERSION, installPrompt, updateApp } from '../pwa.js';
import { getConfig, isConnected, connect, disconnect, syncNow, syncEvents, syncStatus, scheduleSync, serverCall } from '../sync.js';
import { aiStatus, forgetAiStatus, startChatgptSignIn, finishChatgptSignIn, hasPendingSignIn, scriptSource } from '../ai.js';

const GUIDE = 'https://github.com/msalty/projectspotlight-rainier/blob/main/google/README.md';
const PROVIDER_LABEL = { chatgpt: 'your ChatGPT plan', openai: 'an OpenAI API key', claude: 'a Claude API key' };
function ago(t) {
  if (!t) return 'never';
  const s = Math.round((Date.now() - t) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return new Date(t).toLocaleDateString();
}

const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
const mb = (n) => (n / 1048576).toFixed(n > 1e8 ? 0 : 1) + ' MB';

export async function settingsView(root) {
  await loadAll();
  chrome({ title: 'Settings', large: true, tab: 'settings' });
  const cfg = await getConfig();
  const connected = isConnected(cfg);
  root.innerHTML = `
    <section class="card setting" id="aiCard">
      <div class="setting-head">${icon('wand-sparkles')}<div><h3>AI</h3>
        <p class="muted">AI looks at your photos and builds each post: the layout, headline, hazard tags, risks, fixes and caption. It never edits your photos.</p></div></div>
      <div id="aiBody">${connected ? '<p class="muted small">Checking…</p>' : '<p class="muted small">AI runs through your Google script, so first connect <b>Google Sync</b> below.</p>'}</div>
    </section>

    ${connected ? `
    <section class="card setting" id="mktCard" hidden>
      <div class="setting-head">${icon('megaphone')}<div><h3>Marketing prompt</h3>
        <p class="muted">How the AI writes titles, descriptions and captions to win jobs. Edit it to change the voice, what to emphasize or the call to action. Layouts, length limits and the rule against inventing facts stay fixed, so posts always fit and stay honest.</p></div></div>
      <div id="mktBody"></div>
    </section>` : ''}

    <section class="card setting" id="syncCard">
      <div class="setting-head">${icon(connected ? 'cloud' : 'cloud-off')}<div><h3>Google Sync</h3>
        <p class="muted">${connected
          ? 'Projects and your brand sync to your Google Sheet; photos and logos are stored in Google Drive. Use the same web app URL and secret key on every phone and computer.'
          : 'Keep projects in a Google Sheet and photos in Google Drive, and use the app on all your phones and computers.'}</p></div></div>
      ${connected ? `
        <p class="sync-line" id="syncLine"></p>
        <div class="row gap wrap">
          <button class="btn primary" id="syncNowBtn">${icon('refresh-cw')}Sync now</button>
          ${cfg.sheetUrl ? `<a class="btn tonal" href="${esc(cfg.sheetUrl)}" target="_blank" rel="noopener">${icon('sheet')}Open Sheet</a>` : ''}
          ${cfg.folderUrl ? `<a class="btn tonal" href="${esc(cfg.folderUrl)}" target="_blank" rel="noopener">${icon('folder-open')}Open Drive folder</a>` : ''}
          <button class="btn text" id="disconnectBtn">${icon('unplug')}Disconnect</button>
        </div>` : `
        <ol class="howto">
          <li>Follow the <a href="${GUIDE}" target="_blank" rel="noopener"><b>5-minute setup guide</b></a> to add the sync script to a Google Sheet.</li>
          <li>Paste the <b>web app URL</b> and <b>secret key</b> it gives you below.</li>
        </ol>
        <label class="field"><span>Web app URL</span><input id="syncUrl" type="url" inputmode="url" autocapitalize="off" autocomplete="off" placeholder="https://script.google.com/macros/s/…/exec" value="${esc(cfg.url)}"></label>
        <label class="field"><span>Secret key</span><input id="syncToken" autocapitalize="off" autocomplete="off" spellcheck="false" placeholder="From the setup step" value="${esc(cfg.token)}"></label>
        <button class="btn primary" id="connectBtn">${icon('link')}Connect</button>`}
    </section>

    ${standalone ? '' : `
    <section class="card setting">
      <div class="setting-head">${icon('smartphone')}<div><h3>Install the app</h3><p class="muted">Add Rainier Spotlight to your home screen for a full-screen, app-like experience that works offline.</p></div></div>
      ${installPrompt() ? `<button class="btn primary" id="installBtn">${icon('download')}Install app</button>`
        : isIOS ? `<ol class="howto"><li>Tap the <b>Share</b> button in Safari</li><li>Choose <b>Add to Home Screen</b></li><li>Tap <b>Add</b></li></ol>`
        : `<p class="muted small">Use your browser menu and choose <b>Install app</b> or <b>Add to Home screen</b>.</p>`}
    </section>`}

    <section class="card setting">
      <div class="setting-head">${icon('briefcase')}<div><h3>Storage</h3><p class="muted" id="storageInfo">${state.projects.length} project${state.projects.length === 1 ? '' : 's'} saved on this device.</p></div></div>
      <button class="btn tonal" id="persistBtn">${icon('shield-check')}Keep my data safe on this device</button>
      <p class="muted small">Asks the browser not to clear your projects when space runs low.</p>
    </section>

    <section class="card setting">
      <div class="setting-head">${icon('file-down')}<div><h3>Backup</h3><p class="muted">Export everything — projects, photos, brand and logo — to a single file you can restore on any device.</p></div></div>
      <div class="row gap wrap">
        <button class="btn tonal" id="exportBtn">${icon('download')}Export backup</button>
        <button class="btn tonal" id="importBtn">${icon('upload')}Restore backup</button>
      </div>
    </section>

    <section class="card setting">
      <div class="setting-head">${icon('refresh-cw')}<div><h3>App updates</h3><p class="muted">Rainier Spotlight v${VERSION}. New versions install by themselves when you open the app online. If the app has been open a while, tap to get the newest version right now.</p></div></div>
      <button class="btn tonal" id="updateBtn">${icon('refresh-cw')}Update now</button>
    </section>

    <p class="muted small center pad">Rainier Spotlight v${VERSION}</p>`;

  // ---- AI
  if (connected) paintAi().catch((e) => { $('#aiBody', root).innerHTML = `<p class="muted small">${esc(e.message)}</p>`; });

  async function paintAi() {
    const body = $('#aiBody', root);
    if (!body) return;
    const st = await aiStatus({ fresh: true });
    if (st.off === 'outdated') { paintOutdated(body); return; }
    paintMarketing(st);
    const c = st.chatgpt || {};
    const pending = await hasPendingSignIn();
    const using = st.provider ? `<p class="ai-using">${icon('check')}<span>AI is on, using <b>${esc(PROVIDER_LABEL[st.provider])}</b>${st.model ? ` · ${esc(st.model)}` : ''}.</span></p>` : '';
    body.innerHTML = `
      ${using}
      <div class="siwc">
        <h4>Use your ChatGPT plan</h4>
        ${c.connected && c.plan ? `
          <p class="muted small">Signed in as <b>${esc(c.email || 'your ChatGPT account')}</b>. AI requests use the usage included in your ChatGPT plan; nothing is billed by this app.</p>
          <label class="field"><span>Model</span><select id="aiModel"><option>Loading…</option></select></label>
          <div class="row gap wrap">
            <a class="btn tonal" href="${esc(st.usageUrl)}" target="_blank" rel="noopener">${icon('external-link')}Manage usage</a>
            <button class="btn text" id="siwcOut">${icon('log-out')}Sign out</button>
          </div>` : `
          <p class="muted small">Complete AI requests with the usage included in your ChatGPT Plus or Pro plan. You sign in once; the sign-in is kept in your Google script (not on this phone) and works on all your devices.</p>
          ${c.connected && !c.plan ? `<p class="field-warn">You signed in, but ChatGPT plan use wasn’t allowed. Continue again and allow it.</p>` : ''}
          <button class="btn siwc-btn" id="siwcGo">${icon('sparkles')}Continue with ChatGPT</button>
          <div class="siwc-paste" id="siwcPaste" ${pending ? '' : 'hidden'}>
            <ol class="howto">
              <li>Sign in and approve in the page that opened.</li>
              <li>You’ll land on a page that <b>won’t load</b> — its address starts with <code>http://127.0.0.1:1455</code>. That’s expected.</li>
              <li>Copy that whole address from the address bar and paste it here.</li>
            </ol>
            <p class="muted small">This is a one-time step, and easiest on a computer. Once connected, every phone using your Google script has AI.</p>
            <label class="field"><span>Address from the browser</span><input id="siwcUrl" type="url" inputmode="url" autocapitalize="off" autocomplete="off" spellcheck="false" placeholder="http://127.0.0.1:1455/auth/callback?code=…"></label>
            <button class="btn primary" id="siwcFinish">${icon('check')}Finish sign-in</button>
          </div>`}
      </div>
      ${st.provider ? '' : `<p class="muted small">No ChatGPT plan? An OpenAI or Claude API key in your Google script works too — see the <a href="${GUIDE}" target="_blank" rel="noopener">setup guide</a>.</p>`}`;

    $('#siwcGo', root)?.addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      btn.disabled = true;
      // Open the window during the tap so pop-up blockers allow it, then point it at the sign-in page.
      const win = window.open('about:blank', '_blank');
      if (win) win.opener = null;
      try {
        const url = await startChatgptSignIn();
        if (win) win.location.href = url; else location.href = url;
        $('#siwcPaste', root).hidden = false;
      } catch (err) { win?.close(); toast(err.message); } finally { btn.disabled = false; }
    });
    $('#siwcFinish', root)?.addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      btn.disabled = true;
      try {
        const res = await finishChatgptSignIn($('#siwcUrl', root).value);
        if (res.plan && !await db.getMeta('siwc-welcomed')) {
          await db.setMeta('siwc-welcomed', true);
          await sheet({ title: 'You’re using your ChatGPT plan', body: 'AI requests in this app now use the usage included in your ChatGPT plan. You can review usage and set limits for this app in ChatGPT settings.', actions: [{ label: 'Got it', primary: true, icon: 'check', value: true }] });
        } else toast(res.plan ? 'Connected to ChatGPT' : 'Signed in, but ChatGPT plan use wasn’t allowed.');
        paintAi();
      } catch (err) { toast(err.message); btn.disabled = false; }
    });
    $('#siwcOut', root)?.addEventListener('click', async () => {
      if (!await confirmSheet('Sign out of ChatGPT?', 'AI will stop using your ChatGPT plan on all your devices until you sign in again.', 'Sign out', false)) return;
      try {
        const res = await serverCall('chatgptSignOut', {});
        forgetAiStatus();
        toast(res.revoked ? 'Signed out of ChatGPT' : 'Signed out here. If ChatGPT still lists this app, disconnect it in ChatGPT settings.');
        paintAi();
      } catch (err) { toast(err.message); }
    });
    const sel = $('#aiModel', root);
    if (sel) {
      serverCall('aiModels', { provider: 'chatgpt' }).then((m) => {
        sel.innerHTML = m.models.map((x) => `<option value="${esc(x.id)}" ${x.id === m.selected ? 'selected' : ''}>${esc(x.name)}</option>`).join('') || `<option>${esc(m.selected)}</option>`;
      }).catch((err) => { sel.innerHTML = `<option>${esc(err.message)}</option>`; });
      sel.onchange = async () => {
        try { await serverCall('aiSetModel', { provider: 'chatgpt', model: sel.value }); forgetAiStatus(); toast('Model saved'); } catch (err) { toast(err.message); }
      };
    }
  }

  // ---- Marketing prompt (kept in the Google script, so it is the same on every device)
  function paintMarketing(st) {
    const card = $('#mktCard', root), body = $('#mktBody', root);
    if (!card) return;
    card.hidden = false;
    if (!st.marketing) { paintOutdated(body, 'Update your Google script to edit the marketing prompt.'); return; }
    const m = st.marketing;
    let saved = m.prompt;
    body.innerHTML = `
      <p class="mkt-state small" id="mktState"></p>
      <textarea id="mktText" class="mkt-text" rows="14" spellcheck="true" maxlength="3000">${esc(saved)}</textarea>
      <p class="muted small mkt-count" id="mktCount"></p>
      <div class="row gap wrap">
        <button class="btn primary" id="mktSave">${icon('check')}Save prompt</button>
        <button class="btn text" id="mktReset">${icon('undo-2')}Reset to default</button>
      </div>`;
    const ta = $('#mktText', root);
    const paint = () => {
      const v = ta.value.trim();
      const dirty = v !== saved.trim();
      const isDefault = v === m.defaultPrompt.trim();
      $('#mktState', root).innerHTML = dirty ? `${icon('pencil')}<span>Unsaved changes</span>`
        : isDefault ? `${icon('sparkles')}<span>Using the default prompt</span>` : `${icon('check')}<span>Using your custom prompt</span>`;
      $('#mktCount', root).textContent = `${ta.value.length} / 3000 characters`;
      $('#mktSave', root).disabled = !dirty;
      $('#mktReset', root).hidden = isDefault;
    };
    ta.oninput = paint;
    paint();
    $('#mktSave', root).onclick = async (e) => {
      const btn = e.currentTarget;
      btn.disabled = true;
      try {
        const res = await serverCall('aiSetMarketing', { prompt: ta.value });
        saved = res.prompt; ta.value = saved;
        forgetAiStatus();
        toast(res.custom ? 'Marketing prompt saved' : 'Using the default prompt');
      } catch (err) { toast(err.message); }
      paint();
    };
    $('#mktReset', root).onclick = async () => {
      if (ta.value.trim() !== saved.trim() || m.defaultPrompt.trim() !== saved.trim()) {
        if (!await confirmSheet('Reset the marketing prompt?', 'Your edits are replaced with the default prompt. Save to apply it.', 'Reset', false)) return;
      }
      ta.value = m.defaultPrompt; paint(); ta.focus();
    };
  }

  // The connected Google script is older than this app: walk through updating it (same URL, nothing
  // to reconnect).
  function paintOutdated(body, message = 'Your Google script needs a one-time update before AI and ChatGPT sign-in can be used.') {
    body.innerHTML = `
      <p class="field-warn">${esc(message)}</p>
      <ol class="howto">
        <li>Tap <b>Copy new script code</b> below.</li>
        <li>Open your Google Sheet → <b>Extensions → Apps Script</b>. Select everything in <code>Code.gs</code>, paste over it, and click <b>Save</b>.</li>
        <li>In the function drop-down pick <b>setup</b> and click <b>Run</b>. Allow the new permissions it asks for.</li>
        <li><b>Deploy → Manage deployments → ✏️ Edit → Version: New version → Deploy.</b> The URL stays the same.</li>
        <li>Come back here and tap <b>Check again</b>.</li>
      </ol>
      <p class="muted small">Easiest on a computer. Your projects, photos and secret key are kept.</p>
      <div class="row gap wrap">
        <button class="btn primary" id="copyGs">${icon('copy')}Copy new script code</button>
        <button class="btn tonal" id="aiRecheck">${icon('refresh-cw')}Check again</button>
      </div>`;
    $('#copyGs', body).onclick = async () => {
      try { await navigator.clipboard.writeText(await scriptSource()); toast('Script code copied — paste it into Code.gs'); }
      catch (err) { toast(err.message.includes('script code') ? err.message : 'Copy failed — open google/Code.gs from the app’s GitHub repository instead.'); }
    };
    $('#aiRecheck', body).onclick = () => { forgetAiStatus(); $('#aiBody', root).innerHTML = '<p class="muted small">Checking…</p>'; paintAi().catch((e) => { body.innerHTML = `<p class="muted small">${esc(e.message)}</p>`; }); };
  }

  // ---- Google Sync
  const line = $('#syncLine', root);
  if (line) {
    const paint = () => {
      if (!line.isConnected) { syncEvents.removeEventListener('status', paint); return; }
      const st = syncStatus();
      getConfig().then((c) => {
        line.dataset.state = st.state;
        line.innerHTML = st.state === 'syncing' ? `${icon('refresh-cw')}${esc(st.message || 'Syncing…')}`
          : st.state === 'error' ? `${icon('cloud-alert')}${esc(st.message)}`
          : st.state === 'offline' ? `${icon('cloud-off')}${esc(st.message)}`
          : `${icon('check')}Last synced ${ago(c.lastSync)}`;
      });
    };
    syncEvents.addEventListener('status', paint);
    paint();
    $('#syncNowBtn', root).onclick = () => syncNow().catch(() => {});
    $('#disconnectBtn', root).onclick = async () => {
      if (!await confirmSheet('Disconnect Google Sync?', 'Your data stays on this device and in your Google Sheet. You can reconnect any time.', 'Disconnect', false)) return;
      await disconnect();
      toast('Google Sync disconnected');
      settingsView(root);
    };
  }
  $('#connectBtn', root)?.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    btn.innerHTML = `${icon('refresh-cw')}Connecting…`;
    try {
      await connect($('#syncUrl', root).value, $('#syncToken', root).value);
      toast('Connected — your projects are syncing with Google');
      settingsView(root);
    } catch (err) {
      toast(err.message);
      btn.disabled = false;
      btn.innerHTML = `${icon('link')}Connect`;
      if (isConnected(await getConfig())) settingsView(root);
    }
  });

  const info = $('#storageInfo', root);
  if (navigator.storage?.estimate) {
    const [{ usage }, persisted] = await Promise.all([navigator.storage.estimate(), navigator.storage.persisted?.() ?? false]);
    info.textContent += ` Using ${mb(usage || 0)}.`;
    if (persisted) { $('#persistBtn', root).disabled = true; $('#persistBtn', root).innerHTML = `${icon('check')}Storage is protected`; }
  }
  $('#persistBtn', root).onclick = async () => {
    const ok = await navigator.storage?.persist?.();
    toast(ok ? 'Storage protected' : 'Your browser decides automatically — installing the app helps.');
    if (ok) settingsView(root);
  };
  $('#installBtn', root)?.addEventListener('click', async () => {
    const p = installPrompt();
    if (!p) return;
    p.prompt();
    await p.userChoice;
    settingsView(root);
  });

  $('#updateBtn', root).onclick = async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    btn.classList.add('spin');
    try { await updateApp(); } catch (err) { toast(err.message); btn.disabled = false; btn.classList.remove('spin'); }
  };

  $('#exportBtn', root).onclick = async () => {
    toast('Preparing backup…');
    const keys = await db.allBlobKeys();
    const blobs = {};
    for (const k of keys) blobs[k] = await blobToDataURL(await db.getBlob(k));
    const data = { app: 'project-spotlight', version: 1, exported: new Date().toISOString(), clients: state.clients, projects: state.projects, blobs };
    const file = new Blob([JSON.stringify(data)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(file);
    a.download = `project-spotlight-backup-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  };

  $('#importBtn', root).onclick = async () => {
    const f = await pickFile({ accept: 'application/json,.json' });
    if (!f) return;
    try {
      const data = JSON.parse(await f.text());
      if (data.app !== 'project-spotlight') throw new Error('This is not a Project Spotlight backup.');
      if (!await confirmSheet('Restore this backup?', `${data.projects.length} projects and the brand settings will be added. Items with the same ID are replaced.`, 'Restore', false)) return;
      for (const [k, v] of Object.entries(data.blobs || {})) await db.putBlob(await dataURLToBlob(v), k);
      for (const c of data.clients || []) await db.put('clients', c);
      for (const p of data.projects || []) await db.put('projects', p);
      toast('Backup restored');
      scheduleSync(500);
      location.hash = '#/';
    } catch (e) {
      toast('Restore failed: ' + e.message);
    }
  };
}
