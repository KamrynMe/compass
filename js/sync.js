// Supabase sync: device-keyed last-write-wins of the entire export blob.
// Designed to be invisible — set URL + anon key once, then it auto-syncs.
//
// Schema (run once in Supabase SQL editor):
//   create table scheduler_state (
//     device_id uuid primary key,
//     data jsonb not null,
//     updated_at timestamptz not null default now()
//   );
//   alter table scheduler_state enable row level security;
//   (policies: see supabase-admin-auth.sql — only the signed-in admin can
//    read or write this table)
//
// The anon/publishable key is a public token; safe to ship in client. Sync
// requests are sent with the admin's Supabase Auth token (js/admin-auth.js),
// so the database only accepts them from the admin. The device_id keeps
// each device's row separate. To merge two devices' history, the user can
// "Pull from cloud" once on the second device.

const SYNC_DEBOUNCE_MS = 1500;
let _syncTimer = null;
let _syncing = false;
let _lastPullAt = 0;

// Cloud sync is gated behind admin login. Default install = LOCAL ONLY.
const SYNC_PROJECT_URL = 'https://llvqfneoelymvkigltqa.supabase.co';
const SYNC_PROJECT_KEY = 'sb_publishable_klbrY4121TC85eO-jJUwvg_ecZAXqgW';
// Admin login is a real Supabase Auth sign-in (js/admin-auth.js). No password
// is stored in this code.

async function syncConfig() {
  const stored = await getSetting('syncConfig');
  if (stored && stored.url && stored.anonKey && stored.enabled && adminAuthHasSession()) return stored;
  return null;
}

// Returns true on success, false on wrong email/password. Throws on network errors.
async function adminLogIn(email, pass) {
  const ok = await adminAuthSignIn(email, pass);
  if (!ok) return false;
  await setSetting('syncConfig', { url: SYNC_PROJECT_URL, anonKey: SYNC_PROJECT_KEY, enabled: true });
  return true;
}

async function adminLogOut() {
  await setSetting('syncConfig', null);
  await adminAuthSignOut();
}

async function adminIsLoggedIn() {
  const c = await getSetting('syncConfig');
  return !!(c && c.enabled && adminAuthHasSession());
}

async function setSyncConfig(c) { await setSetting('syncConfig', c); }
// Feedback submission — works for ALL users (not just admins) using the public
// anon key. Inserts a row into the `feedback` table.
async function submitFeedback(body, opts = {}) {
  const url = `${SYNC_PROJECT_URL.replace(/\/$/, '')}/rest/v1/feedback`;
  const deviceId = await syncDeviceId();
  const isAdmin = await adminIsLoggedIn().catch(() => false);
  const payload = {
    device_id: deviceId,
    body,
    user_agent: (navigator.userAgent || '').slice(0, 200),
    app_version: 'v1.0.3',
    sender_role: isAdmin ? 'admin' : 'user',
  };
  if (Array.isArray(opts.images) && opts.images.length) payload.images = opts.images;
  const _post = (b) => fetch(url, {
    method: 'POST',
    headers: {
      'apikey': SYNC_PROJECT_KEY,
      'Authorization': `Bearer ${SYNC_PROJECT_KEY}`,
      'Content-Type': 'application/json',
      'Prefer': 'return=minimal',
    },
    body: JSON.stringify(b),
  });
  let r = await _post(payload);
  // Graceful fallback: if the sender_role/images columns aren't present in this
  // Supabase instance yet, retry without them (and tag admin via body prefix).
  if (!r.ok && (r.status === 400 || r.status === 422)) {
    const safe = { device_id: payload.device_id, body: payload.body, user_agent: payload.user_agent, app_version: payload.app_version };
    if (isAdmin && !safe.body.startsWith('[ADMIN] ')) safe.body = '[ADMIN] ' + safe.body;
    r = await _post(safe);
  }
  if (!r.ok && r.status !== 201 && r.status !== 200) {
    const txt = await r.text().catch(() => '');
    throw new Error('HTTP ' + r.status + (txt ? ' — ' + txt.slice(0, 120) : ''));
  }
  return true;
}

async function syncDeviceId() {
  let id = await getSetting('deviceId');
  if (!id) {
    id = (crypto.randomUUID && crypto.randomUUID()) ||
      ('dev_' + Date.now().toString(36) + Math.random().toString(36).slice(2));
    await setSetting('deviceId', id);
  }
  return id;
}

async function syncEnabled() {
  const c = await syncConfig();
  return !!(c && c.url && c.anonKey);
}

// Sync requests carry the admin's auth token. Null when the session has ended.
async function _headers(c) {
  return adminAuthHeaders({
    'Content-Type': 'application/json',
    'Prefer': 'resolution=merge-duplicates,return=minimal',
  });
}

async function pushSyncNow() {
  if (_syncing) return;
  const c = await syncConfig();
  if (!c) return;
  _syncing = true;
  try {
    const data = await exportAll();
    const deviceId = await syncDeviceId();
    const url = `${c.url.replace(/\/$/, '')}/rest/v1/scheduler_state`;
    const headers = await _headers(c);
    if (!headers) { console.warn('sync push skipped: admin session ended'); return; }
    const r = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        device_id: deviceId,
        data,
        updated_at: new Date().toISOString(),
      }),
    });
    if (!r.ok && r.status !== 201 && r.status !== 200) {
      console.warn('sync push failed', r.status, await r.text());
    }
    await setSetting('lastSyncAt', new Date().toISOString());
  } catch (e) {
    console.warn('sync push error', e);
  } finally {
    _syncing = false;
  }
}

function schedulePush() {
  if (_syncTimer) clearTimeout(_syncTimer);
  _syncTimer = setTimeout(pushSyncNow, SYNC_DEBOUNCE_MS);
}

async function pullSyncNow(opts = {}) {
  const c = await syncConfig();
  if (!c) return { ok: false, reason: 'No sync config' };
  const deviceId = await syncDeviceId();
  const url = `${c.url.replace(/\/$/, '')}/rest/v1/scheduler_state?device_id=eq.${deviceId}&select=data,updated_at`;
  try {
    const headers = await _headers(c);
    if (!headers) return { ok: false, reason: 'Admin session ended. Log in again.' };
    const r = await fetch(url, { headers });
    if (!r.ok) return { ok: false, reason: 'HTTP ' + r.status };
    const arr = await r.json();
    if (!arr || !arr.length) return { ok: true, days: 0, message: 'No remote data yet' };
    const remote = arr[0];
    const localExport = await exportAll();
    const merged = mergeExports(localExport, remote.data);
    await importAll(merged);
    _lastPullAt = Date.now();
    await setSetting('lastSyncAt', new Date().toISOString());
    return { ok: true, days: (remote.data.days || []).length };
  } catch (e) {
    return { ok: false, reason: e.message };
  }
}

// Last-write-wins per day record + per-setting key.
function mergeExports(localData, remoteData) {
  const out = { ...localData };
  // Days
  const localDays = new Map((localData.days || []).map((d) => [d.date, d]));
  for (const rd of (remoteData.days || [])) {
    const ld = localDays.get(rd.date);
    if (!ld) localDays.set(rd.date, rd);
    else {
      const lt = new Date(ld.lastEditedAt || 0).getTime();
      const rt = new Date(rd.lastEditedAt || 0).getTime();
      if (rt > lt) localDays.set(rd.date, rd);
    }
  }
  out.days = Array.from(localDays.values()).sort((a, b) => a.date.localeCompare(b.date));
  // Settings (remote wins for keys not held locally; locally-set syncConfig is preserved).
  const skipKeys = new Set(['syncConfig', 'deviceId', 'lastSyncAt', 'debugMomentum', 'lastBackupNagAt', 'themeMode']);
  const localSettings = new Map((localData.settings || []).map((s) => [s.key, s]));
  for (const rs of (remoteData.settings || [])) {
    if (skipKeys.has(rs.key)) continue;
    if (!localSettings.has(rs.key)) localSettings.set(rs.key, rs);
  }
  out.settings = Array.from(localSettings.values());
  return out;
}

// Hook: call from saveDay / setSetting after a normal write.
function maybeAutoSync() {
  syncEnabled().then((on) => { if (on) schedulePush(); });
}

// Combined refresh: pull, merge, push. Returns a stats object.
async function refreshSyncNow() {
  const r = await pullSyncNow();
  // Push the merged state back so cloud reflects whatever local just resolved.
  try { await pushSyncNow(); } catch (_) {}
  return r;
}

// Daily backup — call this from any natural daily event (e.g. weather load).
async function maybeDailyBackup() {
  if (!(await syncEnabled())) return;
  const last = await getSetting('lastSyncAt');
  if (last) {
    const ageH = (Date.now() - new Date(last).getTime()) / 36e5;
    if (ageH < 24) return;
  }
  await pushSyncNow();
}

// On app boot, pull once if config is set, then push pending state.
async function syncBootstrap() {
  if (!(await syncEnabled())) return;
  try {
    await pullSyncNow();
    // Push merged state back so cloud reflects whatever local resolved to.
    await pushSyncNow();
  } catch (_) {}
}

// Flush any pending push synchronously when page is hidden (PWA closed/backgrounded).
if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden' && _syncTimer) {
      clearTimeout(_syncTimer); _syncTimer = null;
      // Fire and forget — best effort.
      pushSyncNow().catch(() => {});
    }
  });
}
