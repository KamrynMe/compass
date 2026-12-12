// Admin sign-in via Supabase Auth (email + password).
//
// No password lives in this code. The admin account is a normal Supabase Auth
// user, and the database only lets that account read/change admin data because
// of the row-level-security policies in supabase-admin-auth.sql.
//
// Used by both admin.html (feedback dashboard) and the app's Settings →
// Advanced → Admin login (cloud sync). Both pages share one origin, so one
// sign-in in a browser covers both.
//
// The URL and publishable key below are public by design (they ship to every
// browser). They identify the project; they do not grant admin access.

const ADMIN_AUTH_URL = 'https://llvqfneoelymvkigltqa.supabase.co';
const ADMIN_AUTH_KEY = 'sb_publishable_klbrY4121TC85eO-jJUwvg_ecZAXqgW';
const ADMIN_SESSION_KEY = 'compass_admin_session';

function _adminReadSession() {
  try {
    const raw = localStorage.getItem(ADMIN_SESSION_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch (_) { return null; }
}

function _adminWriteSession(s) {
  try {
    if (s) localStorage.setItem(ADMIN_SESSION_KEY, JSON.stringify(s));
    else localStorage.removeItem(ADMIN_SESSION_KEY);
  } catch (_) {}
}

function _adminSessionFrom(j) {
  return {
    access_token: j.access_token,
    refresh_token: j.refresh_token,
    // expires_at is seconds since epoch; fall back to expires_in.
    expires_at: j.expires_at || (Math.floor(Date.now() / 1000) + (j.expires_in || 3600)),
    email: (j.user && j.user.email) || '',
  };
}

async function _adminTokenRequest(grantType, body) {
  const r = await fetch(`${ADMIN_AUTH_URL}/auth/v1/token?grant_type=${grantType}`, {
    method: 'POST',
    headers: { 'apikey': ADMIN_AUTH_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.access_token) {
    const msg = j.error_description || j.msg || j.error || ('HTTP ' + r.status);
    const err = new Error(msg);
    err.status = r.status;
    throw err;
  }
  return j;
}

// Returns true on success, false on wrong email/password. Throws on network errors.
async function adminAuthSignIn(email, password) {
  try {
    const j = await _adminTokenRequest('password', { email, password });
    _adminWriteSession(_adminSessionFrom(j));
    return true;
  } catch (e) {
    if (e.status === 400 || e.status === 401) return false;
    throw e;
  }
}

function adminAuthHasSession() {
  const s = _adminReadSession();
  return !!(s && s.refresh_token);
}

function adminAuthEmail() {
  const s = _adminReadSession();
  return (s && s.email) || '';
}

let _adminRefreshing = null;

// Returns a valid access token, refreshing it if it is close to expiring.
// Returns null when there is no session or the refresh was rejected.
async function adminAuthToken() {
  const s = _adminReadSession();
  if (!s || !s.refresh_token) return null;
  const now = Math.floor(Date.now() / 1000);
  if (s.access_token && s.expires_at - now > 60) return s.access_token;
  if (!_adminRefreshing) {
    _adminRefreshing = (async () => {
      try {
        const j = await _adminTokenRequest('refresh_token', { refresh_token: s.refresh_token });
        const next = _adminSessionFrom(j);
        if (!next.email) next.email = s.email;
        _adminWriteSession(next);
        return next.access_token;
      } catch (e) {
        // A rejected refresh token means the session is over. A network error
        // keeps the session so it can retry later (offline PWA).
        if (e.status === 400 || e.status === 401) _adminWriteSession(null);
        return null;
      } finally {
        _adminRefreshing = null;
      }
    })();
  }
  return _adminRefreshing;
}

// Headers for REST calls made as the signed-in admin. Null if not signed in.
async function adminAuthHeaders(extra = {}) {
  const token = await adminAuthToken();
  if (!token) return null;
  return { 'apikey': ADMIN_AUTH_KEY, 'Authorization': `Bearer ${token}`, ...extra };
}

async function adminAuthSignOut() {
  const s = _adminReadSession();
  _adminWriteSession(null);
  if (s && s.access_token) {
    try {
      await fetch(`${ADMIN_AUTH_URL}/auth/v1/logout`, {
        method: 'POST',
        headers: { 'apikey': ADMIN_AUTH_KEY, 'Authorization': `Bearer ${s.access_token}` },
      });
    } catch (_) {}
  }
}
