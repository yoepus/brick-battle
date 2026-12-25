/* Configuration from environment variables (read once per cold start).
 *
 * First-run safety: nothing falls back to a default secret.
 *  - no database URL            -> db:false. /api/me says {accounts:false, online:false}; the game
 *                                  and guest play still work (static files need no function).
 *  - SESSION_SECRET missing/short -> accounts:false (no sign-in, no register, no admin).
 *  - ADMIN_PASSWORD missing/short -> admin:false and registration:false.
 *  - INVITE_CODES is optional: codes are normally made in /admin and kept in the database.
 *    Registration is open whenever /admin is on; a new account still needs a valid code.
 * Online rooms only need the database (room tokens are random and stored as SHA-256 hashes). */

function int(v, d, min, max) {
  const n = Number.parseInt(v, 10);
  if (!Number.isFinite(n)) return d;
  return Math.min(max, Math.max(min, n));
}
function bool(v, d) {
  if (v === undefined || v === null || v === '') return d;
  return /^(1|true|yes|on)$/i.test(String(v).trim());
}

// Order matters: Neon's Vercel integration sets DATABASE_URL (pooled) and POSTGRES_URL; the
// unpooled names are the fallback. A "pglite:" URL (local dev / tests) selects in-process PGlite.
export const DB_URL_VARS = ['DATABASE_URL', 'POSTGRES_URL', 'DATABASE_URL_UNPOOLED', 'POSTGRES_URL_NON_POOLING'];

export const DEFAULT_ICE = [{ urls: 'stun:stun.l.google.com:19302' }, { urls: 'stun:stun.cloudflare.com:3478' }];

function parseIce(raw, warnings) {
  if (!raw) return DEFAULT_ICE;
  let v;
  try { v = JSON.parse(raw); } catch (e) { warnings.push('ICE_SERVERS is not valid JSON; using the default STUN servers.'); return DEFAULT_ICE; }
  const ok = Array.isArray(v) && v.length > 0 && v.length <= 10 && v.every((s) => s && typeof s === 'object' &&
    (typeof s.urls === 'string' || (Array.isArray(s.urls) && s.urls.length && s.urls.every((u) => typeof u === 'string'))) &&
    [].concat(s.urls).every((u) => /^(stun|stuns|turn|turns):/.test(u)) &&
    (s.username === undefined || typeof s.username === 'string') && (s.credential === undefined || typeof s.credential === 'string'));
  if (!ok) { warnings.push('ICE_SERVERS must be a JSON list like [{"urls":"stun:..."}]; using the default STUN servers.'); return DEFAULT_ICE; }
  return v.map((s) => { const o = { urls: s.urls }; if (s.username) o.username = s.username; if (s.credential) o.credential = s.credential; return o; });
}

export function loadConfig(env = process.env) {
  const warnings = [];
  let dbVar = null, dbUrl = '';
  for (const k of DB_URL_VARS) { if (env[k]) { dbVar = k; dbUrl = String(env[k]).trim(); break; } }
  if (!dbUrl) {
    // Vercel storage integrations can add a custom prefix (e.g. STORAGE_DATABASE_URL). Accept any
    // variable whose name ENDS in one of the known names and whose value is a Postgres URL.
    const keys = Object.keys(env).sort();
    for (const suffix of DB_URL_VARS) {
      const k = keys.find((n) => n.endsWith('_' + suffix) && /^postgres(ql)?:\/\//i.test(String(env[n] || '').trim()));
      if (k) { dbVar = k; dbUrl = String(env[k]).trim(); break; }
    }
  }
  const secret = env.SESSION_SECRET || '';
  const secretOk = secret.length >= 32;
  if (!secret) warnings.push('SESSION_SECRET not set: accounts are OFF (guest play only).');
  else if (!secretOk) warnings.push('SESSION_SECRET is shorter than 32 characters: accounts are OFF.');
  const adminUser = String(env.ADMIN_USER || 'admin').trim().toLowerCase();
  const adminPassword = env.ADMIN_PASSWORD || '';
  const adminOk = adminPassword.length >= 10;
  if (!adminPassword) warnings.push('ADMIN_PASSWORD not set: /admin is off and registration is closed.');
  else if (!adminOk) warnings.push('ADMIN_PASSWORD is shorter than 10 characters: /admin is off and registration is closed.');
  let inviteCodes = String(env.INVITE_CODES || '').split(',').map((s) => s.trim()).filter(Boolean);
  for (const c of inviteCodes) {
    if (!/^[A-Za-z0-9_-]{4,64}$/.test(c)) warnings.push('INVITE_CODES entry ignored (4-64 chars of A-Z a-z 0-9 _ -): ' + c.slice(0, 3) + '...');
  }
  inviteCodes = inviteCodes.filter((c) => /^[A-Za-z0-9_-]{4,64}$/.test(c));
  const db = !!dbUrl;
  if (!db) warnings.push('No database URL (' + DB_URL_VARS.join(' / ') + '): accounts and online play are OFF.');

  const onVercel = !!env.VERCEL;
  const accounts = db && secretOk;
  const cfg = {
    onVercel,
    db, dbVar, dbUrl,
    dbDriver: String(env.DB_DRIVER || '').trim().toLowerCase(),   // neon | pg | pglite (auto when empty)
    sessionSecret: secretOk ? secret : '',
    adminUser,
    adminPassword: adminOk ? adminPassword : '',
    inviteCodes,
    accounts,
    admin: accounts && adminOk,
    registration: accounts && adminOk,
    online: db,
    allowUploads: bool(env.ALLOW_UPLOADS, true),
    maxPartsPerUser: int(env.MAX_PARTS_PER_USER, 300, 0, 100000),
    maxUploadBytes: int(env.MAX_UPLOAD_BYTES, 400 * 1024, 1024, 2 * 1024 * 1024),
    maxTotalImageBytes: int(env.MAX_TOTAL_IMAGE_MB, 700, 1, 100000) * 1024 * 1024,
    ice: parseIce(env.ICE_SERVERS, warnings),
    // Optional relay (Cloudflare Realtime TURN) for players whose networks will not connect directly (a phone hotspot,
    // strict routers, some countries). Both values come from a "TURN key" made in the Cloudflare dashboard.
    cfTurnKeyId: /^[A-Za-z0-9_-]{8,128}$/.test(String(env.CF_TURN_KEY_ID || '').trim()) ? String(env.CF_TURN_KEY_ID).trim() : '',
    cfTurnToken: /^[A-Za-z0-9._-]{16,512}$/.test(String(env.CF_TURN_API_TOKEN || '').trim()) ? String(env.CF_TURN_API_TOKEN).trim() : '',
    // Force the Secure cookie flag. On Vercel every request is https, so it is always set there.
    cookieSecure: onVercel || bool(env.COOKIE_SECURE, false),
    // Test hook only (scales every rate-limit window/lockout). Ignored on Vercel.
    rateScale: !onVercel && Number(env.BB_RATE_SCALE) > 0 ? Number(env.BB_RATE_SCALE) : 1,
    warnings
  };
  return cfg;
}
