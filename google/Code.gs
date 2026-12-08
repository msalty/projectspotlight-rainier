/**
 * Project Spotlight — Google Sheets + Google Drive sync backend.
 *
 * Paste this file into the Apps Script editor of a Google Sheet (Extensions → Apps Script),
 * run `setup` once, then deploy it as a web app. Full steps: google/README.md in the repository.
 *
 * Storage:
 *   - Sheet "Projects" and "Clients": one row per record. The `json` column holds the full record
 *     (the source of truth); the other columns are there so the data is readable in the Sheet.
 *   - Sheet "Files": photo/logo id → Google Drive file.
 *   - Drive folder "Project Spotlight": Photos/ (originals used by the app) and Graphics/ (exported posts).
 *
 * The app talks to this script with POST requests carrying a secret key created by `setup`.
 *
 * AI (photo analysis and writing) runs through this script so no credential ever reaches a phone:
 *   - ChatGPT plan: connect with "Continue with ChatGPT" in the app (Settings → AI). Tokens are kept in
 *     this script's properties (CHATGPT_CREDS) and refreshed here; a weekly trigger keeps them alive.
 *   - or Script Property OPENAI_API_KEY (an OpenAI API key), optional AI_MODEL_OPENAI;
 *   - or Script Property ANTHROPIC_API_KEY (a Claude API key), optional CLAUDE_MODEL.
 *   AI_PROVIDER (chatgpt | openai | claude) forces one when several are set up.
 */

var PROJECT_COLS = ['id', 'title', 'client', 'category', 'location', 'description', 'template', 'size', 'before', 'after', 'updated', 'deleted', 'serverTime', 'json'];
var CLIENT_COLS = ['id', 'name', 'trade', 'phone', 'website', 'serviceArea', 'logo', 'updated', 'deleted', 'serverTime', 'json'];
var FILE_COLS = ['id', 'fileId', 'mime', 'bytes', 'name', 'url', 'created'];
var MAX_JSON = 49000; // a Sheets cell holds 50,000 characters

// ---------------------------------------------------------------- one-time setup

function setup() {
  var props = PropertiesService.getScriptProperties();
  var active = SpreadsheetApp.getActiveSpreadsheet();
  if (active) props.setProperty('SHEET_ID', active.getId());
  var token = props.getProperty('TOKEN');
  if (!token) {
    token = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '').slice(0, 8);
    props.setProperty('TOKEN', token);
  }
  sheet_('Projects', PROJECT_COLS);
  sheet_('Clients', CLIENT_COLS);
  sheet_('Files', FILE_COLS);
  folder_('Photos');
  folder_('Graphics');
  ensureKeepAlive_();
  Logger.log('Setup complete.\n\nYour secret key:\n\n    %s\n\nNext: Deploy → New deployment → Web app (Execute as: Me, Who has access: Anyone).', token);
  return token;
}

/** Creates a new secret key. Every device must reconnect with the new key afterwards. */
function resetSecretKey() {
  PropertiesService.getScriptProperties().deleteProperty('TOKEN');
  return setup();
}

// ---------------------------------------------------------------- web app entry points

function doGet() {
  return json_({ ok: true, app: 'project-spotlight', message: 'Project Spotlight sync is running. Paste this URL into the app\'s Settings.' });
}

function doPost(e) {
  var req;
  try {
    req = JSON.parse(e.postData.contents);
  } catch (err) {
    return json_({ ok: false, error: 'Bad request' });
  }
  var token = PropertiesService.getScriptProperties().getProperty('TOKEN');
  if (!token || !req || req.token !== token) return json_({ ok: false, code: 401, error: 'Wrong secret key. Check Settings in the app.' });
  var action = ACTIONS[req.action];
  if (!action) return json_({ ok: false, error: 'Unknown action: ' + req.action });
  var lock = null;
  if (action.lock) {
    lock = LockService.getScriptLock();
    lock.waitLock(30000);
  }
  try {
    var out = action.fn(req) || {};
    out.ok = true;
    return json_(out);
  } catch (err) {
    return json_({ ok: false, error: String((err && err.message) || err) });
  } finally {
    if (lock) lock.releaseLock();
  }
}

var ACTIONS = {
  info: { lock: false, fn: info_ },
  pull: { lock: true, fn: pull_ },
  push: { lock: true, fn: push_ },
  hasBlobs: { lock: false, fn: hasBlobs_ },
  putBlob: { lock: true, fn: putBlob_ },
  getBlob: { lock: false, fn: getBlob_ },
  putGraphic: { lock: false, fn: putGraphic_ },
  aiAnalyze: { lock: false, fn: aiAnalyze_ },
  aiRewrite: { lock: false, fn: aiRewrite_ },
  aiSeries: { lock: false, fn: aiSeries_ },
  aiStatus: { lock: false, fn: aiStatus_ },
  aiModels: { lock: false, fn: aiModels_ },
  aiSetModel: { lock: false, fn: aiSetModel_ },
  aiSetMarketing: { lock: false, fn: aiSetMarketing_ },
  chatgptStart: { lock: false, fn: chatgptStart_ },
  chatgptFinish: { lock: false, fn: chatgptFinish_ },
  chatgptSignOut: { lock: false, fn: chatgptSignOut_ },
  geocode: { lock: false, fn: geocode_ },
};

// ---------------------------------------------------------------- actions

function info_() {
  return { sheetUrl: spreadsheet_().getUrl(), folderUrl: root_().getUrl(), now: Date.now(), ai: aiEnabled_(), aiProvider: aiProvider_() };
}

// Records changed on the server after `since` (server clock), including deletions.
function pull_(req) {
  var since = Number(req.since) || 0;
  var now = Date.now();
  return {
    now: now,
    ai: aiEnabled_(),
    projects: changedSince_(sheet_('Projects', PROJECT_COLS), since),
    clients: changedSince_(sheet_('Clients', CLIENT_COLS), since),
  };
}

// Upserts records; a record older than the one already stored is skipped and reported as stale.
function push_(req) {
  var files = fileMap_();
  var stale = [];
  var clients = table_(sheet_('Clients', CLIENT_COLS), CLIENT_COLS);
  var projects = table_(sheet_('Projects', PROJECT_COLS), PROJECT_COLS);

  (req.clients || []).forEach(function (c) {
    if (!upsert_(clients, c, clientRow_(c, files))) stale.push(c.id);
  });
  var names = clientNames_(clients);
  (req.projects || []).forEach(function (p) {
    if (!upsert_(projects, p, projectRow_(p, names, files))) stale.push(p.id);
  });
  (req.deleted || []).forEach(function (d) {
    var rec = { id: d.id, updated: d.updated, deleted: true };
    if (!upsert_(d.kind === 'client' ? clients : projects, rec, { id: d.id })) stale.push(d.id);
  });
  return { stale: stale, now: Date.now() };
}

function hasBlobs_(req) {
  var files = fileMap_();
  return { missing: (req.ids || []).filter(function (id) { return !files[id]; }) };
}

function putBlob_(req) {
  if (!req.id || !req.data) throw new Error('Missing photo data');
  var files = fileMap_();
  if (files[req.id]) return { url: files[req.id].url, existed: true };
  var mime = req.mime || 'image/jpeg';
  var ext = mime.indexOf('png') >= 0 ? '.png' : '.jpg';
  var name = safeName_(req.name || 'photo') + ' (' + String(req.id).slice(0, 8) + ')' + ext;
  var blob = Utilities.newBlob(Utilities.base64Decode(req.data), mime, name);
  var file = folder_('Photos').createFile(blob);
  sheet_('Files', FILE_COLS).appendRow([req.id, file.getId(), mime, blob.getBytes().length, name, file.getUrl(), new Date()]);
  return { url: file.getUrl() };
}

function getBlob_(req) {
  var f = fileMap_()[req.id];
  if (!f) return { missing: true };
  var blob = DriveApp.getFileById(f.fileId).getBlob();
  return { mime: f.mime || blob.getContentType(), data: Utilities.base64Encode(blob.getBytes()) };
}

function putGraphic_(req) {
  if (!req.data) throw new Error('Missing image data');
  var name = safeName_(req.name || 'project-spotlight') + '.jpg';
  var file = folder_('Graphics').createFile(Utilities.newBlob(Utilities.base64Decode(req.data), req.mime || 'image/jpeg', name));
  return { url: file.getUrl(), folderUrl: folder_('Graphics').getUrl() };
}

// ---------------------------------------------------------------- AI (ChatGPT plan, OpenAI API key or Claude)
//
// The app never holds an AI credential. It sends photos and notes here; this script calls the AI
// with whichever provider is set up, in this order unless AI_PROVIDER says otherwise:
//   1. "chatgpt" — the owner's ChatGPT Plus/Pro plan, connected with Sign in with ChatGPT in the
//      app's Settings. Tokens are stored in this script's properties and refreshed here.
//   2. "openai"  — Script Property OPENAI_API_KEY (billed to an OpenAI API account).
//   3. "claude"  — Script Property ANTHROPIC_API_KEY.

var AI_DEFAULT_MODEL = 'claude-opus-5';
var OPENAI_DEFAULT_MODEL = 'gpt-5-mini';
var OPENAI_API = 'https://api.openai.com/v1';
var SIWC_ISSUER = 'https://auth.openai.com';
var SIWC_AUTHORIZE = 'https://auth.openai.com/api/accounts/authorize';
var SIWC_TOKEN = 'https://auth.openai.com/api/accounts/oauth/token';
var SIWC_REDIRECT = 'http://127.0.0.1:1455/auth/callback';
var SIWC_SCOPES = 'openid profile email offline_access resource.invoke chatgpt.tokens.use.direct';
var SIWC_PLAN_SCOPE = 'chatgpt.tokens.use.direct';
var SIWC_AGENT_NAME = 'Rainier Project Spotlight';
var USAGE_URL = 'https://chatgpt.com/settings/usage';

function props_() { return PropertiesService.getScriptProperties(); }

function chatgptCreds_() { return parse_(props_().getProperty('CHATGPT_CREDS')) || {}; }
function saveChatgptCreds_(c) { props_().setProperty('CHATGPT_CREDS', JSON.stringify(c)); }
function chatgptReady_() { var c = chatgptCreds_(); return !!(c.refresh_token && c.plan); }

function aiProviders_() {
  var p = props_();
  return { chatgpt: chatgptReady_(), openai: !!p.getProperty('OPENAI_API_KEY'), claude: !!p.getProperty('ANTHROPIC_API_KEY') };
}

function aiProvider_() {
  var have = aiProviders_();
  var forced = props_().getProperty('AI_PROVIDER');
  if (forced && have[forced]) return forced;
  return have.chatgpt ? 'chatgpt' : have.openai ? 'openai' : have.claude ? 'claude' : null;
}

function aiEnabled_() { return !!aiProvider_(); }

function modelFor_(provider) {
  var p = props_();
  if (provider === 'chatgpt') return p.getProperty('AI_MODEL_CHATGPT') || firstChatgptModel_();
  if (provider === 'openai') return p.getProperty('AI_MODEL_OPENAI') || p.getProperty('OPENAI_MODEL') || OPENAI_DEFAULT_MODEL;
  return p.getProperty('CLAUDE_MODEL') || AI_DEFAULT_MODEL;
}

// ---- Sign in with ChatGPT (ChatGPT plan usage)
// Follows OpenAI's flow for open-source and self-hosted apps: the app opens the authorize page with
// PKCE, the owner pastes back the loopback callback address, and this script — the "host" that keeps
// the credentials — exchanges the code and refreshes tokens. No client secret is involved.

function hostId_() {
  var p = props_();
  var id = p.getProperty('CHATGPT_HOST_ID');
  if (!id) { id = 'urn:uuid:' + Utilities.getUuid(); p.setProperty('CHATGPT_HOST_ID', id); }
  return id;
}

function oidc_() {
  var cache = CacheService.getScriptCache();
  var hit = cache.get('oidc');
  if (hit) return JSON.parse(hit);
  var conf = {};
  try {
    var res = UrlFetchApp.fetch(SIWC_ISSUER + '/.well-known/openid-configuration', { muteHttpExceptions: true });
    if (res.getResponseCode() === 200) conf = JSON.parse(res.getContentText());
  } catch (e) { /* fall back to the documented endpoints */ }
  var out = {
    authorize: conf.authorization_endpoint || SIWC_AUTHORIZE,
    token: conf.token_endpoint || SIWC_TOKEN,
    revoke: conf.revocation_endpoint || '',
  };
  cache.put('oidc', JSON.stringify(out), 21600);
  return out;
}

// Everything the app needs to build the authorize URL (it keeps the PKCE verifier, state and nonce).
function chatgptStart_() {
  var c = chatgptCreds_();
  return {
    authorize: oidc_().authorize,
    clientId: c.client_id || '',
    hostId: hostId_(),
    agentName: SIWC_AGENT_NAME,
    redirectUri: SIWC_REDIRECT,
    scope: SIWC_SCOPES,
    resource: OPENAI_API,
    loginHint: c.email || '',
  };
}

function b64urlJson_(part) {
  var s = String(part || '').replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4) s += '=';
  return JSON.parse(Utilities.newBlob(Utilities.base64Decode(s)).getDataAsString());
}

function tokenRequest_(form) {
  var res = UrlFetchApp.fetch(oidc_().token, { method: 'post', payload: form, muteHttpExceptions: true });
  var data = parse_(res.getContentText()) || {};
  return { code: res.getResponseCode(), data: data };
}

// Exchanges the authorization code. The ID token arrives straight from OpenAI's token endpoint over
// TLS, so (per OpenID Connect Core §3.1.3.7) its issuer, audience, expiry and nonce are checked here
// and the TLS connection stands in for a signature check, which Apps Script has no RSA verifier for.
function chatgptFinish_(req) {
  var clientId = String(req.clientId || '');
  if (!/^oaiapp_|^[\w-]{6,}$/.test(clientId) || clientId === 'dynamic_agent_client') throw new Error('The sign-in did not return an app registration. Start again from Settings.');
  if (!req.code || !req.verifier) throw new Error('Missing sign-in code.');
  var prev = chatgptCreds_();
  if (prev.client_id && prev.client_id !== clientId && !req.newAccount) throw new Error('That sign-in belongs to a different app registration. Start again from Settings.');
  var r = tokenRequest_({
    grant_type: 'authorization_code', client_id: clientId, code: req.code, code_verifier: req.verifier,
    redirect_uri: req.redirectUri || SIWC_REDIRECT, resource: OPENAI_API,
  });
  if (r.code !== 200) {
    var err = r.data.error_description || r.data.error || ('error ' + r.code);
    if (r.data.error === 'invalid_grant') err = 'That sign-in link was already used or has expired. Start again from Settings.';
    throw new Error('ChatGPT sign-in failed: ' + err);
  }
  var t = r.data;
  var claims = b64urlJson_(String(t.id_token || '').split('.')[1]);
  var aud = [].concat(claims.aud || []);
  if (claims.iss !== SIWC_ISSUER || aud.indexOf(clientId) < 0) throw new Error('ChatGPT sign-in could not be verified (issuer/audience).');
  if (!claims.exp || claims.exp * 1000 < Date.now() - 60000) throw new Error('ChatGPT sign-in expired. Try again.');
  if (req.nonce && claims.nonce !== req.nonce) throw new Error('ChatGPT sign-in could not be verified (nonce).');
  if (prev.subject && prev.subject !== claims.sub && !req.newAccount) throw new Error('You signed in with a different ChatGPT account than before. Sign out in Settings first to switch accounts.');
  var scopes = String(t.scope || '').split(/\s+/).filter(String);
  var creds = {
    email: claims.email || '', subject: claims.sub, client_id: clientId, ext_agent_host_id: hostId_(),
    access_token: t.access_token, refresh_token: t.refresh_token, token_type: t.token_type || 'Bearer',
    expires_at: Date.now() + (Number(t.expires_in) || 3600) * 1000, scopes: scopes,
    plan: scopes.indexOf(SIWC_PLAN_SCOPE) >= 0, saved_at: new Date().toISOString(),
  };
  saveChatgptCreds_(creds);
  CacheService.getScriptCache().remove('chatgpt-models');
  ensureKeepAlive_();
  return { email: creds.email, plan: creds.plan, models: creds.plan ? chatgptModels_() : [] };
}

var UNUSABLE_REFRESH = ['invalid_grant', 'invalid_refresh_token', 'token_expired', 'refresh_token_expired', 'refresh_token_invalidated', 'refresh_token_reused'];

// A valid access token, refreshing (serialized under the script lock) when it is near expiry.
function chatgptAccessToken_(force) {
  var c = chatgptCreds_();
  if (!c.refresh_token) throw new Error('ChatGPT is not connected. Sign in from Settings → AI.');
  if (!force && c.access_token && Date.now() < c.expires_at - 120000) return c.access_token;
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    c = chatgptCreds_(); // another request may have refreshed while we waited
    if (!force && c.access_token && Date.now() < c.expires_at - 120000) return c.access_token;
    var r = tokenRequest_({ grant_type: 'refresh_token', client_id: c.client_id, refresh_token: c.refresh_token, resource: OPENAI_API });
    if (r.code !== 200) {
      var code = typeof r.data.error === 'string' ? r.data.error : (r.data.error && r.data.error.code) || r.data.code || '';
      if (UNUSABLE_REFRESH.indexOf(code) >= 0 || r.code === 401) {
        c.access_token = ''; c.refresh_token = ''; c.plan = false;
        saveChatgptCreds_(c);
        throw new Error('Your ChatGPT sign-in has expired or was disconnected. Sign in again from Settings → AI.');
      }
      if (code === 'invalid_client') throw new Error('The ChatGPT app registration is no longer valid. Sign out and sign in again from Settings → AI.');
      throw new Error('Could not renew the ChatGPT sign-in (' + (code || r.code) + '). Try again in a minute.');
    }
    var t = r.data;
    c.access_token = t.access_token;
    if (t.refresh_token) c.refresh_token = t.refresh_token;
    c.expires_at = Date.now() + (Number(t.expires_in) || 3600) * 1000;
    if (t.scope) { c.scopes = String(t.scope).split(/\s+/).filter(String); c.plan = c.scopes.indexOf(SIWC_PLAN_SCOPE) >= 0; }
    saveChatgptCreds_(c);
    return c.access_token;
  } finally {
    lock.releaseLock();
  }
}

/** Runs weekly (installed on first sign-in) so the 30-day refresh token never lapses. */
function chatgptKeepAlive() {
  if (chatgptCreds_().refresh_token) chatgptAccessToken_(true);
}

function ensureKeepAlive_() {
  try {
    var exists = ScriptApp.getProjectTriggers().some(function (t) { return t.getHandlerFunction() === 'chatgptKeepAlive'; });
    if (!exists) ScriptApp.newTrigger('chatgptKeepAlive').timeBased().everyDays(7).create();
  } catch (e) { /* needs the "manage triggers" permission: run setup again to grant it */ }
}

function chatgptSignOut_() {
  var c = chatgptCreds_();
  var confirmed = false;
  var revoke = oidc_().revoke;
  if (c.refresh_token && revoke) {
    for (var i = 0; i < 3 && !confirmed; i++) {
      try {
        var res = UrlFetchApp.fetch(revoke, { method: 'post', payload: { token: c.refresh_token, token_type_hint: 'refresh_token', client_id: c.client_id }, muteHttpExceptions: true });
        confirmed = res.getResponseCode() === 200;
        if (res.getResponseCode() < 500) break;
      } catch (e) { /* retry */ }
      Utilities.sleep(800 * (i + 1));
    }
  }
  // Keep the registration (client ID, account) and the host ID for the next sign-in.
  saveChatgptCreds_({ client_id: c.client_id, email: c.email, subject: c.subject, ext_agent_host_id: c.ext_agent_host_id });
  return { revoked: confirmed };
}

function firstChatgptModel_() {
  var list = chatgptModels_();
  if (!list.length) throw new Error('No ChatGPT models are available for this account.');
  return list[0].id;
}

function chatgptModels_() {
  var cache = CacheService.getScriptCache();
  var hit = cache.get('chatgpt-models');
  if (hit) return JSON.parse(hit);
  var res = UrlFetchApp.fetch(OPENAI_API + '/models', { headers: { Authorization: 'Bearer ' + chatgptAccessToken_() }, muteHttpExceptions: true });
  var data = parse_(res.getContentText()) || {};
  if (res.getResponseCode() !== 200) throw new Error(openaiError_(res.getResponseCode(), data, 'chatgpt'));
  var list = (data.models || []).filter(function (m) { return m.visibility === 'list'; })
    .map(function (m) { return { id: m.slug, name: m.display_name || m.slug }; });
  cache.put('chatgpt-models', JSON.stringify(list), 3600);
  return list;
}

function openaiKeyModels_() {
  var res = UrlFetchApp.fetch(OPENAI_API + '/models', { headers: { Authorization: 'Bearer ' + props_().getProperty('OPENAI_API_KEY') }, muteHttpExceptions: true });
  var data = parse_(res.getContentText()) || {};
  if (res.getResponseCode() !== 200) throw new Error(openaiError_(res.getResponseCode(), data, 'openai'));
  return (data.data || []).map(function (m) { return m.id; })
    .filter(function (id) { return /^(gpt-|o\d)/.test(id) && !/(audio|realtime|transcribe|tts|image|search|embedding|instruct)/.test(id); })
    .sort().reverse().map(function (id) { return { id: id, name: id }; });
}

// ---- app-facing actions

function aiStatus_() {
  var c = chatgptCreds_();
  var provider = aiProvider_();
  var out = {
    provider: provider,
    providers: aiProviders_(),
    chatgpt: { connected: !!c.refresh_token, plan: !!c.plan, email: c.email || '', registered: !!c.client_id, model: props_().getProperty('AI_MODEL_CHATGPT') || '' },
    model: '',
    usageUrl: USAGE_URL,
    marketing: { prompt: marketingPrompt_(), custom: !!props_().getProperty('AI_MARKETING_PROMPT'), defaultPrompt: DEFAULT_MARKETING_PROMPT },
  };
  try { if (provider) out.model = modelFor_(provider); } catch (e) { out.modelError = String(e.message || e); }
  return out;
}

function aiModels_(req) {
  var provider = req.provider || aiProvider_();
  if (provider === 'chatgpt') return { provider: provider, models: chatgptModels_(), selected: modelFor_('chatgpt') };
  if (provider === 'openai') return { provider: provider, models: openaiKeyModels_(), selected: modelFor_('openai') };
  return { provider: provider, models: [], selected: provider ? modelFor_(provider) : '' };
}

function aiSetModel_(req) {
  var key = req.provider === 'chatgpt' ? 'AI_MODEL_CHATGPT' : req.provider === 'openai' ? 'AI_MODEL_OPENAI' : null;
  if (!key) throw new Error('Unknown provider');
  if (req.model) props_().setProperty(key, String(req.model)); else props_().deleteProperty(key);
  return { model: modelFor_(req.provider) };
}

// The owner's marketing prompt, edited in the app's Settings → Marketing prompt. Clearing it, or
// saving the default unchanged, goes back to DEFAULT_MARKETING_PROMPT (so future improvements to the
// default reach owners who never customized it).
function aiSetMarketing_(req) {
  var text = String(req.prompt || '').replace(/\r\n?/g, '\n').trim();
  if (text.length > MARKETING_MAX) throw new Error('The marketing prompt is too long (' + text.length + ' of ' + MARKETING_MAX + ' characters).');
  if (!text || text === DEFAULT_MARKETING_PROMPT) props_().deleteProperty('AI_MARKETING_PROMPT');
  else props_().setProperty('AI_MARKETING_PROMPT', text);
  return { prompt: marketingPrompt_(), custom: !!props_().getProperty('AI_MARKETING_PROMPT') };
}

// ---- model calls

// Readable message for an OpenAI error, including ChatGPT-plan specific codes.
function openaiError_(status, data, provider) {
  var e = (data && data.error) || {};
  var code = e.code || '';
  var plan = provider === 'chatgpt';
  var msgs = {
    subscription_sharing_usage_limit_exceeded: 'You have reached your ChatGPT usage limit for this app. Check ' + USAGE_URL,
    subscription_sharing_user_not_eligible: 'This ChatGPT account or workspace can\'t use its plan in other apps (Plus or Pro is required).',
    subscription_sharing_usage_unavailable: 'ChatGPT couldn\'t check your plan usage right now. Try again in a minute.',
    subscription_sharing_user_unavailable: 'ChatGPT is temporarily unavailable. Try again in a minute.',
    subscription_sharing_invalid_user: 'ChatGPT didn\'t accept this sign-in. Sign in again from Settings → AI.',
    subscription_sharing_unsupported_capability: 'This ChatGPT model doesn\'t support part of the request (' + (e.param || 'unknown') + '). Pick another model in Settings → AI.',
  };
  if (msgs[code]) return msgs[code];
  if (status === 401) return plan ? 'ChatGPT didn\'t accept this sign-in. Sign in again from Settings → AI.' : 'Your OpenAI API key was rejected. Check OPENAI_API_KEY in the Google script.';
  if (status === 429) return plan ? 'ChatGPT usage limit reached. Check ' + USAGE_URL : 'OpenAI rate limit or quota reached. Try again shortly, or check your API billing.';
  if (status === 403 && plan) return 'ChatGPT plan usage was refused (' + (code || (data && data.detail) || 'permission') + ').';
  if (status === 503) return 'The AI service is busy or unavailable. Try again in a minute.';
  return (e.message || (data && data.detail) || ('AI error ' + status)) + (code ? ' [' + code + ']' : '');
}

// Calls the Responses API (stream: true, store: false — required for ChatGPT plan usage) and returns
// the parsed JSON object that the model produced for `schema`.
function openaiJson_(provider, instructions, content, schemaName, schema) {
  var model = modelFor_(provider);
  var body = {
    model: model,
    instructions: instructions,
    input: [{ role: 'user', content: content }],
    text: { format: { type: 'json_schema', name: schemaName, schema: schema, strict: true } },
    reasoning: { effort: 'low' },
    store: false,
    stream: true,
  };
  for (var attempt = 0; attempt < 3; attempt++) {
    var token = provider === 'chatgpt' ? chatgptAccessToken_(attempt > 0 && body._retryAuth) : props_().getProperty('OPENAI_API_KEY');
    var res = UrlFetchApp.fetch(OPENAI_API + '/responses', {
      method: 'post', contentType: 'application/json', muteHttpExceptions: true,
      headers: { Authorization: 'Bearer ' + token, Accept: 'text/event-stream' },
      payload: JSON.stringify(body, function (k, v) { return k === '_retryAuth' ? undefined : v; }),
    });
    var status = res.getResponseCode();
    var text = res.getContentText();
    if (status !== 200) {
      var data = parse_(text) || {};
      var param = data.error && data.error.param;
      // Models without reasoning settings reject the field: drop it and retry once.
      if (status === 400 && body.reasoning && /reasoning/.test(String(param || (data.error && data.error.message) || ''))) { delete body.reasoning; continue; }
      if (status === 401 && provider === 'chatgpt' && !body._retryAuth) { body._retryAuth = true; continue; }
      throw new Error(openaiError_(status, data, provider));
    }
    return { json: parseStream_(text, provider), model: model };
  }
  throw new Error('The AI request failed. Please try again.');
}

// Reads a Responses server-sent-event stream that UrlFetchApp delivered in one piece.
function parseStream_(text, provider) {
  var out = '', completed = null;
  text.split('\n').forEach(function (line) {
    if (line.indexOf('data:') !== 0) return;
    var ev = parse_(line.slice(5).trim());
    if (!ev) return;
    if (ev.type === 'response.output_text.delta') out += ev.delta || '';
    else if (ev.type === 'response.completed') completed = ev.response || {};
    else if (ev.type === 'response.failed') throw new Error(openaiError_(0, { error: (ev.response && ev.response.error) || {} }, provider));
    else if (ev.type === 'response.incomplete') throw new Error('The AI reply was cut off (' + ((ev.response && ev.response.incomplete_details && ev.response.incomplete_details.reason) || 'incomplete') + '). Please try again.');
    else if (ev.type === 'error') throw new Error(openaiError_(0, { error: ev.error || ev }, provider));
  });
  if (!completed) throw new Error('The AI reply ended early. Please try again.');
  if (!out && completed.output) {
    completed.output.forEach(function (item) {
      (item.content || []).forEach(function (c) { if (c.type === 'output_text') out += c.text; });
    });
  }
  var json = parse_(out);
  if (!json) throw new Error('Could not read the AI reply. Please try again.');
  return json;
}

function claudeJson_(system, content, schema) {
  var key = props_().getProperty('ANTHROPIC_API_KEY');
  var model = modelFor_('claude');
  var body = {
    model: model, max_tokens: 8000, system: system,
    messages: [{ role: 'user', content: content }],
    output_config: { format: { type: 'json_schema', schema: schema } },
  };
  var headers = { 'x-api-key': key, 'anthropic-version': '2023-06-01' };
  if (!/haiku/.test(model)) body.output_config.effort = 'low';
  if (model === 'claude-opus-5' || model === 'claude-fable-5-1') {
    body.fallbacks = 'default';
    headers['anthropic-beta'] = 'server-side-fallback-2026-07-01';
  }
  var res = UrlFetchApp.fetch('https://api.anthropic.com/v1/messages', {
    method: 'post', contentType: 'application/json', headers: headers,
    payload: JSON.stringify(body), muteHttpExceptions: true,
  });
  var code = res.getResponseCode();
  var data = parse_(res.getContentText());
  if (code !== 200) {
    var msg = (data && data.error && data.error.message) || ('Claude API error ' + code);
    if (code === 401) msg = 'Your Claude API key was rejected. Check ANTHROPIC_API_KEY in the Google script.';
    if (code === 429 || code === 529) msg = 'Claude is busy right now. Try again in a minute.';
    throw new Error(msg);
  }
  if (data.stop_reason === 'refusal') throw new Error('Claude declined this one. Try rewording your notes.');
  if (data.stop_reason === 'max_tokens') throw new Error('The AI reply was cut off. Please try again.');
  var text = (data.content || []).filter(function (b) { return b.type === 'text'; }).map(function (b) { return b.text; }).join('');
  var json = parse_(text);
  if (!json) throw new Error('Could not read the AI reply. Please try again.');
  return { json: json, model: data.model };
}

// One structured call through whichever provider is active. `images`: [{ label, mime, data }].
function aiJson_(system, prompt, images, schemaName, schema) {
  var provider = aiProvider_();
  if (!provider) throw new Error('AI is off. Sign in with ChatGPT in Settings → AI, or add an API key to the Google script.');
  var content = [];
  (images || []).forEach(function (img) {
    if (provider === 'claude') {
      content.push({ type: 'text', text: img.label + ':' });
      content.push({ type: 'image', source: { type: 'base64', media_type: img.mime || 'image/jpeg', data: img.data } });
    } else {
      content.push({ type: 'input_text', text: img.label + ':' });
      content.push({ type: 'input_image', image_url: 'data:' + (img.mime || 'image/jpeg') + ';base64,' + img.data, detail: 'auto' });
    }
  });
  content.push(provider === 'claude' ? { type: 'text', text: prompt } : { type: 'input_text', text: prompt });
  var r = provider === 'claude' ? claudeJson_(system, content, schema) : openaiJson_(provider, system, content, schemaName, schema);
  return { json: r.json, provider: provider, model: r.model };
}

// ---- "Snap and let AI decide": classify the photos and write the whole post

var ANALYZE_SYSTEM = [
  'You are the social media designer and copywriter for a licensed electrical contractor, and you think like a master electrician.',
  'The owner snaps job-site photos on a phone; you decide what kind of post they make and write every word on it.',
  '',
  'Post kinds and the template to use:',
  '- hazard: unsafe or non-code-compliant electrical work (open or unboxed splices, missing covers or knockouts, exposed or damaged wiring,',
  '  scorched/melted parts, double taps, wrong breaker or wire size when clearly visible, cheater/adapter plugs, improper grounding,',
  '  deteriorated service-entrance cable, corroded meters or panels, DIY hacks, overloaded strips). Template "rs-hazard" when the photos',
  '  show 2-3 different problems (give each photo a 1-3 word label like "OPEN SPLICE" and a one-sentence caption), plus 3-4 risks,',
  '  3-4 solutions and a callout. Template "rs-watch" when the photos show one problem (labels "REAL PHOTO"; title "Watch out",',
  '  subtitle "If you see this", a 2-3 sentence description of what is wrong, 3-4 risks, callout). Headline "Hazard Spotlight",',
  '  kicker "See it. Know it. Stay safe." Hazard posts show problems that are still there: if a photo shows the problem',
  '  already repaired, the post is kind "fixed" (template "rs-fixed"), not hazard.',
  '- before_after: the same area before and after the work. Template "rs-split". Roles "before" and "after".',
  '- fixed: a repair or troubleshooting call where the photos show the problem we found and the repair (a burnt outlet replaced,',
  '  a melted breaker swapped, a bad splice redone). Template "rs-fixed": the problem photo is role "before" with a 1-2 word label',
  '  ("FOUND" or the problem, e.g. "MELTED OUTLET"), the repair photo is "after" ("FIXED" or e.g. "NEW GFCI"). risks: 2-4 lines on',
  '  what was wrong and why it mattered; solutions: 2-4 lines on what we did. Headline "Found & Fixed", kicker "Found it. Fixed it.',
  '  Safe again." Prefer fixed over before_after when the story is a problem solved rather than an upgrade.',
  '- project: finished work with no before photo. Template "rs-project": the best wide shot is "main", a close-up is "detail".',
  '- in_progress: work underway (rough-in, trenching, a panel half done). Template "rs-project"; the signoff looks ahead,',
  '  e.g. "Looking forward to the trim out!"',
  '- review: a screenshot or photo of a customer review (Google, Facebook, Yelp, Nextdoor, a text message). Template "rs-review",',
  '  headline "Customer Review", kicker like "5-Star Google Review". Copy the review words exactly (shorten only by cutting whole',
  '  sentences, to under 320 characters); the reviewer as first name plus last initial; stars as shown (default 5); source.',
  '- promo: the owner wants to sell a service (an EV charger, a generator, a panel upgrade, lighting), said in the notes or the',
  '  post kind. Template "rs-promo" with the best photo of that service as "main". headline "Service Spotlight" or the service',
  '  (e.g. "EV Chargers"); title: the service or the payoff; subtitle: who it is for or the benefit; points: 3-4 customer benefits',
  '  of that service (under 45 characters each, general truths only, no numbers you were not given); callout: a short invitation',
  '  under 40 characters like "Ready to charge at home?" (the phone number is printed next to it).',
  '- tips: an educational safety post, when the owner asks for tips or the notes name a safety topic. Template "rs-tips";',
  '  an optional photo as "main". headline "Safety Tips"; kicker like "Stay safe. Stay powered."; title: the topic (e.g. "Outlet',
  '  safety"); subtitle optional; points: 3-5 numbered tips a homeowner can act on (under 60 characters each, accurate and',
  '  widely accepted advice only); callout under 50 characters, e.g. "Questions? Give us a call."',
  '- other: anything else electrical worth posting; use "rs-project".',
  'Headlines for project, in_progress and before_after: "Project Spotlight" (or "Before & After" for before_after if it reads better).',
  '',
  'Photos are numbered in the order they were uploaded. Return one entry per photo in "photos", ordered the way they should appear',
  '(most important first), each with its number n and a role: before, after, main, detail, hazard (a hazard photo to show),',
  'review (a review screenshot) or skip (blurry, duplicate or off-topic; it stays attached to the post but is not shown).',
  'Hazard posts show at most 3 photos; mark the strongest ones "hazard" and the rest "detail".',
  '',
  'Writing rules:',
  '- Only state what is visible or in the owner\'s notes. Never invent brands, amperages, prices, timelines, permits, warranties or',
  '  quotes. Do not cite NEC article numbers. Explain hazards in plain words a homeowner understands.',
  '- title: 2-5 words, printed huge in capitals. subtitle: 3-7 words, printed under it in the accent color (location-free).',
  '- description: 1-3 sentences, under 260 characters. signoff: optional upbeat script line under 40 characters, or "".',
  '- labels: 1-3 words. captions: one sentence under 110 characters. risks and solutions: each under 70 characters.',
  '- callout: under 70 characters, e.g. "If you see these issues, call a qualified electrician."',
  '- points (promo and tips only): short lines, each one a single idea, no ending period.',
  '- Promo posts may only name offers listed under "What we offer" in the marketing approach or in the owner\'s notes.',
  '- Never include street addresses, house numbers, license plates or customers\' full names. Never mention AI.',
  '- caption: a 2-4 short paragraph Instagram/Facebook caption with up to 3 emojis, ending with an invitation to reach out.',
  '  No phone number, website or hashtags (the app adds them). hashtags: 8-12, lowercase, starting with #.',
  '- Use "" or [] for fields that do not apply to the chosen kind. The owner\'s notes override what the photos suggest.',
].join('\n');

// How the copy sells: the editable part of the instructions. Everything in ANALYZE_SYSTEM (post kinds,
// layouts, lengths, never inventing facts) stays fixed so posts always fit and stay honest.
var DEFAULT_MARKETING_PROMPT = [
  'Goal: every post should make a homeowner or business owner in our service area trust us and want to call.',
  'Write to win jobs, not just to describe them.',
  '',
  'Titles',
  '- Lead with the result the customer gets, not the task: safety, comfort, savings, reliability, peace of mind.',
  '- Concrete and punchy, no filler. "No More Tripped Breakers" beats "Electrical Work Completed".',
  '',
  'Descriptions',
  '- Problem, then what we did, then why it matters to the customer, in plain words.',
  '- Use one specific detail from the photos (neat wiring, a labeled panel, new fixtures) as proof of quality.',
  '- Mention the town naturally when it is known: local posts earn more trust and reach.',
  '',
  'Hazard posts',
  '- Create urgency without scare tactics: say what could really happen (fire, shock, outages) and that it is fixable.',
  '- Make calling a qualified electrician the obvious next step.',
  '',
  'Captions',
  '- The first line is the hook and shows before "more": a question, a surprising detail from the job, or the payoff.',
  '- Short paragraphs. Talk to the reader as "you".',
  '- Build trust: workmanship, safety, a clean job site, respect for the home.',
  '- End with one clear call to action (call, text or message us).',
  '',
  'What we offer',
  '- Licensed & insured. Free estimates.',
  '- Mention these when they fit. Never promise anything else (discounts, financing, response times) unless the',
  '  owner\'s notes say so.',
  '',
  'Voice',
  '- Confident, friendly, local and proud of the work. Sound like the owner, not an ad agency.',
  '- No hype or cliches ("best in town", "look no further", "second to none"), no ALL-CAPS sentences, and no false',
  '  urgency like "limited time" unless the owner says so.',
  '',
  'Hashtags',
  '- Mix local tags (town, county, state), service tags and a couple of broad ones.',
].join('\n');
var MARKETING_MAX = 3000; // Script properties hold at most 9 KB per value.

function marketingPrompt_() { return props_().getProperty('AI_MARKETING_PROMPT') || DEFAULT_MARKETING_PROMPT; }

// The fixed instructions plus the owner's marketing approach, which may not override them.
function withMarketing_(system) {
  return system + '\n\nMarketing approach, set by the owner. Follow it for voice and persuasion, but the rules above always win:'
    + ' keep every length limit, and never invent facts, prices or guarantees, or any offer not named below or in the'
    + ' owner\'s notes.\n' + marketingPrompt_();
}

// How many photos each layout needs and can show: [min, max].
var TEMPLATE_PHOTOS = {
  'rs-hazard': [1, 3], 'rs-watch': [1, 2], 'rs-project': [1, 2], 'rs-split': [2, 2], 'rs-review': [0, 1],
  'rs-fixed': [1, 2], 'rs-promo': [1, 1], 'rs-tips': [0, 1],
};

var ANALYZE_SCHEMA = {
  type: 'object', additionalProperties: false,
  required: ['kind', 'template', 'headline', 'kicker', 'title', 'subtitle', 'description', 'signoff', 'category', 'photos', 'risks', 'solutions', 'points', 'callout', 'review', 'caption', 'hashtags'],
  properties: {
    kind: { type: 'string', enum: ['hazard', 'before_after', 'fixed', 'project', 'in_progress', 'promo', 'tips', 'review', 'other'] },
    template: { type: 'string', enum: Object.keys(TEMPLATE_PHOTOS) },
    headline: { type: 'string' },
    kicker: { type: 'string' },
    title: { type: 'string' },
    subtitle: { type: 'string' },
    description: { type: 'string' },
    signoff: { type: 'string' },
    category: { type: 'string' },
    photos: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false, required: ['n', 'role', 'label', 'caption'],
        properties: {
          n: { type: 'integer' },
          role: { type: 'string', enum: ['before', 'after', 'main', 'detail', 'hazard', 'review', 'skip'] },
          label: { type: 'string' },
          caption: { type: 'string' },
        },
      },
    },
    risks: { type: 'array', items: { type: 'string' } },
    solutions: { type: 'array', items: { type: 'string' } },
    points: { type: 'array', items: { type: 'string' } },
    callout: { type: 'string' },
    review: {
      type: 'object', additionalProperties: false, required: ['text', 'name', 'stars', 'source'],
      properties: { text: { type: 'string' }, name: { type: 'string' }, stars: { type: 'integer' }, source: { type: 'string' } },
    },
    caption: { type: 'string' },
    hashtags: { type: 'array', items: { type: 'string' } },
  },
};

function aiAnalyze_(req) {
  var c = req.client || {}, p = req.project || {};
  var images = (req.images || []).slice(0, 8).map(function (img, i) {
    return { label: 'Photo ' + (i + 1), mime: img.mime || 'image/jpeg', data: img.data };
  });
  if (!images.length && !req.notes) throw new Error('Add at least one photo.');
  var lines = ['Business: ' + (c.name || 'a local electrical contractor') + (c.serviceArea ? ', serving ' + c.serviceArea : '')];
  if (p.location) lines.push('Job town: ' + p.location + ' (you may mention the town, never an address)');
  if (req.kind) lines.push('The owner says this is a "' + req.kind + '" post.');
  lines.push('Owner\'s notes: ' + (req.notes || '(none: rely on the photos)'));
  var n = images.length;
  var allowed = Object.keys(TEMPLATE_PHOTOS).filter(function (t) { return n === 0 || TEMPLATE_PHOTOS[t][0] <= n; });
  lines.push('Number of photos: ' + n);
  if (n === 1) {
    lines.push('There is exactly ONE photo, so only one-photo layouts are possible: ' + allowed.join(', ') + '. Never "rs-split".',
      'If the one photo is itself a before/after collage, or the owner calls it before & after, use kind "before_after" with',
      'template "rs-project" and role "main". If it shows several hazards, "rs-hazard" with one photo is fine.');
  } else if (n > 1) {
    lines.push('There are ' + n + ' photos. Prefer a layout that shows as many of the useful ones as possible',
      '(rs-hazard shows up to 3, rs-watch 2, rs-split 2, rs-fixed 2, rs-project 2: a main photo and an inset; rs-promo and',
      'rs-tips show 1). Use rs-review only for a review, and rs-promo or rs-tips only when the owner asks for one.');
  }
  lines.push('Allowed templates: ' + allowed.join(', ') + '.');
  lines.push('', 'Decide the post kind and template, assign every photo, and write the post.');
  var schema = JSON.parse(JSON.stringify(ANALYZE_SCHEMA));
  schema.properties.template.enum = allowed;
  var r = aiJson_(withMarketing_(ANALYZE_SYSTEM), lines.join('\n'), images, 'spotlight_post', schema);
  if (allowed.indexOf(r.json.template) < 0) r.json.template = 'rs-project';
  return { result: r.json, provider: r.provider, model: r.model };
}

// ---- Quick rewrites: shorter, punchier or a new angle, for the words on the graphic or the caption

var REWRITE_STYLES = {
  shorter: 'Make it noticeably shorter and tighter (about a third fewer words) while keeping the main point.',
  punchier: 'Make it punchier: a sharper hook, stronger verbs and more energy. Still honest, still the owner\'s voice.',
  angle: 'Take a different angle: lead with a different benefit, detail or feeling than the current version, so it reads fresh.',
};
var REWRITE_POST_SCHEMA = {
  type: 'object', additionalProperties: false,
  required: ['title', 'subtitle', 'description', 'signoff', 'callout', 'risks', 'solutions', 'points'],
  properties: {
    title: { type: 'string' }, subtitle: { type: 'string' }, description: { type: 'string' }, signoff: { type: 'string' },
    callout: { type: 'string' },
    risks: { type: 'array', items: { type: 'string' } },
    solutions: { type: 'array', items: { type: 'string' } },
    points: { type: 'array', items: { type: 'string' } },
  },
};
var REWRITE_CAPTION_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['caption', 'hashtags'],
  properties: { caption: { type: 'string' }, hashtags: { type: 'array', items: { type: 'string' } } },
};

function aiRewrite_(req) {
  var style = REWRITE_STYLES[req.style];
  if (!style) throw new Error('Unknown rewrite style.');
  var post = req.post || {}, c = req.client || {};
  var caption = req.target === 'caption';
  var lines = [
    'Business: ' + (c.name || 'a local electrical contractor') + (c.serviceArea ? ', serving ' + c.serviceArea : ''),
    'Rewrite ' + (caption ? 'the social media caption' : 'the words on the graphic') + ' of this existing post. ' + style,
    'Keep exactly the same facts: add nothing that is not already in the post or the owner\'s notes. Keep every length limit.',
  ];
  if (caption) {
    lines.push('Return only the caption body: leave out the phone/website line and the hashtags (the app adds them back).',
      'Return the hashtags separately, keeping the current ones.', '', 'Current caption:', String(post.caption || ''));
  } else {
    lines.push('Fields that are empty stay empty ("" or []). Lists keep the same number of items or fewer, in the same order of',
      'importance. The post is a "' + (post.kind || 'project') + '" post using the "' + (post.template || 'rs-project') + '" layout.', '',
      'Current post (JSON):', JSON.stringify({
        title: post.title || '', subtitle: post.subtitle || '', description: post.description || '', signoff: post.signoff || '',
        callout: post.callout || '', risks: post.risks || [], solutions: post.solutions || [], points: post.points || [],
      }));
  }
  if (req.project && req.project.location) lines.push('Job town: ' + req.project.location);
  if (req.notes) lines.push('Owner\'s notes: ' + req.notes);
  var r = aiJson_(withMarketing_(ANALYZE_SYSTEM), lines.join('\n'), [], 'rewrite', caption ? REWRITE_CAPTION_SCHEMA : REWRITE_POST_SCHEMA);
  return { result: r.json, provider: r.provider, model: r.model };
}

// ---- One job, several posts: plan a short series of different posts from one job's photos

function aiSeries_(req) {
  var c = req.client || {}, p = req.project || {};
  var images = (req.images || []).slice(0, 8).map(function (img, i) {
    return { label: 'Photo ' + (i + 1), mime: img.mime || 'image/jpeg', data: img.data };
  });
  if (images.length < 2) throw new Error('Pick at least two photos from the job.');
  var n = images.length;
  var allowed = Object.keys(TEMPLATE_PHOTOS).filter(function (t) { return TEMPLATE_PHOTOS[t][0] <= n && t !== 'rs-review'; });
  var lines = ['Business: ' + (c.name || 'a local electrical contractor') + (c.serviceArea ? ', serving ' + c.serviceArea : '')];
  if (p.location) lines.push('Job town: ' + p.location + ' (you may mention the town, never an address)');
  lines.push('Owner\'s notes: ' + (req.notes || '(none: rely on the photos)'), 'Number of photos: ' + n, '',
    'All of these photos are from ONE job. Plan a short series of 2 or 3 different posts the owner can publish over a week',
    '(4 only if there are 6 or more strong photos). Every post uses a different template and tells a different part of the story.',
    'A good series, when the photos support it: the problem (rs-hazard, rs-watch or rs-fixed), the result (rs-split, rs-project',
    'or rs-fixed), and a safety tips post (rs-tips) on the same topic, with one photo or none. Each post can reuse photos, but',
    'should lead with different photos when possible. Only plan posts the photos really support: if they only support one, return one.',
    'For each post, "photos" lists only the photos that post shows (numbered as uploaded), each with its role; leave the rest out.',
    'Write each post completely, following all the rules for its kind, and give each a different caption.',
    'series: a 2-5 word name for the job, e.g. "Lititz panel upgrade".',
    'Allowed templates: ' + allowed.join(', ') + '.');
  var post = JSON.parse(JSON.stringify(ANALYZE_SCHEMA));
  post.properties.template.enum = allowed;
  var schema = {
    type: 'object', additionalProperties: false, required: ['series', 'posts'],
    properties: { series: { type: 'string' }, posts: { type: 'array', items: post } },
  };
  var r = aiJson_(withMarketing_(ANALYZE_SYSTEM), lines.join('\n'), images, 'post_series', schema);
  var posts = (r.json.posts || []).slice(0, 4);
  posts.forEach(function (x) { if (allowed.indexOf(x.template) < 0) x.template = 'rs-project'; });
  return { result: { series: r.json.series || '', posts: posts }, provider: r.provider, model: r.model };
}

/** Run this once from the editor after setting up a provider to check AI works. */
function testAi() {
  var out = aiAnalyze_({
    notes: 'found an open splice in an attic and a junction box with no cover, homeowner wants it fixed',
    client: { name: 'Test Electric', serviceArea: 'Lancaster County, PA' },
    project: { location: 'Lancaster, PA' },
  });
  Logger.log(JSON.stringify(out, null, 2));
}

// ---------------------------------------------------------------- place names

// Turns coordinates into "Town, ST" with Google's geocoder (no street address is returned to the app).
function geocode_(req) {
  var r = Maps.newGeocoder().reverseGeocode(Number(req.lat), Number(req.lon));
  var city = '', region = '', county = '';
  ((r && r.results) || []).forEach(function (res) {
    (res.address_components || []).forEach(function (c) {
      if (!city && (c.types.indexOf('locality') >= 0 || c.types.indexOf('postal_town') >= 0)) city = c.long_name;
      if (!region && c.types.indexOf('administrative_area_level_1') >= 0) region = c.short_name;
      if (!county && c.types.indexOf('administrative_area_level_2') >= 0) county = c.long_name;
    });
  });
  return { place: [city || county, region].filter(Boolean).join(', ') };
}

// ---------------------------------------------------------------- rows

function projectRow_(p, clientNames, files) {
  return {
    id: p.id,
    title: p.title || '',
    client: clientNames[p.clientId] || '',
    category: p.category || '',
    location: p.location || '',
    description: p.description || '',
    template: p.template || '',
    size: p.size || '',
    before: link_(files, p.photos && p.photos.before, 'Before photo'),
    after: link_(files, p.photos && p.photos.after, 'After photo'),
  };
}

function clientRow_(c, files) {
  return {
    id: c.id,
    name: c.name || '',
    trade: c.trade || '',
    phone: c.phone || '',
    website: c.website || '',
    serviceArea: c.serviceArea || '',
    logo: link_(files, c.logo, 'Logo'),
  };
}

function link_(files, id, label) {
  var f = id && files[id];
  return f ? '=HYPERLINK("' + f.url + '","' + label + '")' : '';
}

// Loads a sheet once so many records can be upserted without re-reading it.
function table_(sheet, cols) {
  var data = sheet.getDataRange().getValues();
  var rows = {};
  for (var i = 1; i < data.length; i++) rows[String(data[i][0])] = i;
  return { sheet: sheet, cols: cols, data: data, rows: rows };
}

// Writes a record if it is at least as new as the stored one. Returns false when the stored copy is newer.
function upsert_(t, rec, row) {
  if (!rec || !rec.id) return true;
  var json = JSON.stringify(rec);
  if (json.length > MAX_JSON) throw new Error('Record ' + rec.id + ' is too large to store');
  var cols = t.cols, jsonCol = cols.indexOf('json');
  var rowIndex = t.rows[String(rec.id)];
  if (rowIndex) {
    var existing = parse_(t.data[rowIndex][jsonCol]);
    if (existing && Number(existing.updated) > Number(rec.updated)) return false;
    // A deletion keeps the row readable (title, client…) and just flags it.
    if (rec.deleted) cols.forEach(function (c, i) { if (row[c] === undefined) row[c] = t.data[rowIndex][i]; });
  }
  row.updated = new Date(Number(rec.updated) || Date.now());
  row.deleted = rec.deleted ? true : '';
  row.serverTime = Date.now();
  row.json = json;
  var values = cols.map(function (c) { return row[c] === undefined ? '' : row[c]; });
  if (rowIndex) {
    t.sheet.getRange(rowIndex + 1, 1, 1, cols.length).setValues([values]);
    t.data[rowIndex] = values;
  } else {
    t.sheet.appendRow(values);
    t.data.push(values);
    t.rows[String(rec.id)] = t.data.length - 1;
  }
  return true;
}

function changedSince_(sheet, since) {
  var data = sheet.getDataRange().getValues();
  var head = data[0] || [];
  var st = head.indexOf('serverTime'), js = head.indexOf('json');
  var out = [];
  for (var i = 1; i < data.length; i++) {
    if (Number(data[i][st]) > since) {
      var rec = parse_(data[i][js]);
      if (rec) out.push(rec);
    }
  }
  return out;
}

function clientNames_(t) {
  var names = {}, js = t.cols.indexOf('json');
  for (var i = 1; i < t.data.length; i++) {
    var c = parse_(t.data[i][js]);
    if (c && !c.deleted) names[c.id] = c.name || '';
  }
  return names;
}

function fileMap_() {
  var data = sheet_('Files', FILE_COLS).getDataRange().getValues();
  var map = {};
  for (var i = 1; i < data.length; i++) {
    if (data[i][0]) map[data[i][0]] = { fileId: data[i][1], mime: data[i][2], url: data[i][5] };
  }
  return map;
}

// ---------------------------------------------------------------- helpers

function parse_(s) {
  try { return s ? JSON.parse(s) : null; } catch (e) { return null; }
}

function safeName_(s) {
  return String(s).replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ').trim().slice(0, 120) || 'file';
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function spreadsheet_() {
  var props = PropertiesService.getScriptProperties();
  var id = props.getProperty('SHEET_ID');
  if (id) return SpreadsheetApp.openById(id);
  var active = SpreadsheetApp.getActiveSpreadsheet();
  if (active) { props.setProperty('SHEET_ID', active.getId()); return active; }
  var created = SpreadsheetApp.create('Project Spotlight');
  props.setProperty('SHEET_ID', created.getId());
  return created;
}

function sheet_(name, cols) {
  var ss = spreadsheet_();
  var sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
    sh.getRange(1, 1, 1, cols.length).setValues([cols]).setFontWeight('bold');
    sh.setFrozenRows(1);
    var first = ss.getSheets()[0];
    if (first.getName() === 'Sheet1' && first.getLastRow() === 0 && ss.getSheets().length > 1) ss.deleteSheet(first);
  }
  return sh;
}

function root_() {
  var props = PropertiesService.getScriptProperties();
  var id = props.getProperty('FOLDER_ID');
  if (id) {
    try { return DriveApp.getFolderById(id); } catch (e) { /* folder was deleted; recreate */ }
  }
  var folder = DriveApp.createFolder('Project Spotlight');
  props.setProperty('FOLDER_ID', folder.getId());
  return folder;
}

function folder_(name) {
  var root = root_();
  var it = root.getFoldersByName(name);
  return it.hasNext() ? it.next() : root.createFolder(name);
}
