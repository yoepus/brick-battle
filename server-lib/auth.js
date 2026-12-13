/* Accounts and sessions (ported unchanged in behaviour from the parked Node server).
 * - Passwords: scrypt (N=16384, r=8, p=1, 64-byte key), 16-byte random salt per user,
 *   crypto.timingSafeEqual for the compare. Unknown usernames still pay for one scrypt run.
 * - Sessions: 256-bit random token in the cookie; only HMAC-SHA256(SESSION_SECRET, token) is stored. */
import crypto from 'node:crypto';

const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 64, maxmem: 64 * 1024 * 1024 };
export const PW_MIN = 6;
const PW_MAX = 200;
const USER_SESSION_MS = 30 * 24 * 3600 * 1000;    // 30 days, sliding
const ADMIN_SESSION_MS = 12 * 3600 * 1000;        // 12 hours, sliding
const SLIDE_AFTER_MS = 60 * 1000;                 // refresh expiry at most once a minute per session

// Reserved and rude names. Matched against the whole name and (for rude words) as substrings
// once underscores and digits used as letters are folded away.
export const RESERVED = new Set(['admin', 'administrator', 'root', 'system', 'sys', 'moderator', 'mod', 'mods', 'staff',
  'support', 'help', 'owner', 'server', 'api', 'null', 'undefined', 'guest', 'anonymous', 'anon', 'everyone',
  'all', 'nobody', 'official', 'brickbattle', 'brick_battle', 'claude', 'anthropic', 'test', 'me', 'you']);
// SUBSTR are blocked anywhere in the name; WORDS only as a whole name or a whole part between
// underscores/digits (so "skill", "grape" and "peacock" stay allowed).
const SUBSTR = ['fuck', 'shit', 'cunt', 'nigg', 'nazi', 'hitler', 'porn', 'whore', 'slut', 'bitch', 'penis',
  'vagina', 'wank', 'twat', 'asshole', 'retard', 'kkk', 'rapist', 'dildo', 'jizz', 'cum_'];
const WORDS = new Set(['sex', 'sexy', 'rape', 'dick', 'cock', 'pussy', 'tits', 'boob', 'boobs', 'fag', 'arse', 'ass',
  'piss', 'poop', 'crap', 'kill', 'killer', 'idiot', 'stupid', 'dumb', 'hate', 'damn', 'butt', 'loser', 'nude', 'naked']);
const LEET = { 0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's', 7: 't', 8: 'b', 9: 'g' };

function nameRules(name, extraReserved) {
  const leet = name.replace(/[0-9]/g, (d) => LEET[d] || '');
  const folded = leet.replace(/_/g, '');
  if (RESERVED.has(name) || RESERVED.has(folded) || RESERVED.has(name.replace(/[0-9_]+$/, '')) ||
      (extraReserved && extraReserved.has(name))) return { ok: false, code: 'bad_name' };
  for (const w of SUBSTR) if (name.includes(w) || folded.includes(w.replace(/_/g, ''))) return { ok: false, code: 'rude_name' };
  const tokens = name.split(/[_0-9]+/).concat(leet.split('_'), [folded]);
  for (const t of tokens) if (t && WORDS.has(t)) return { ok: false, code: 'rude_name' };
  return { ok: true, name };
}

export function checkUsername(raw, extraReserved) {
  if (typeof raw !== 'string') return { ok: false, code: 'bad_name' };
  const name = raw.trim().toLowerCase();
  if (!/^[a-z0-9_]{3,16}$/.test(name)) return { ok: false, code: 'bad_name' };
  return nameRules(name, extraReserved);
}

// Guest nickname for online rooms: 3-12 letters/digits, same reserved and rude-word filter.
// The displayed form keeps the player's capitals; the check runs on the lowercase form.
export function checkNickname(raw, extraReserved) {
  if (typeof raw !== 'string') return { ok: false, code: 'bad_name' };
  const nick = raw.trim();
  if (!/^[A-Za-z0-9]{3,12}$/.test(nick)) return { ok: false, code: 'bad_name' };
  const r = nameRules(nick.toLowerCase(), extraReserved);
  return r.ok ? { ok: true, name: nick } : r;
}

export function checkPassword(pw) {
  if (typeof pw !== 'string') return { ok: false, code: 'short_key' };
  if (pw.length < PW_MIN) return { ok: false, code: 'short_key' };
  if (pw.length > PW_MAX) return { ok: false, code: 'long_key' };
  return { ok: true };
}

function scryptAsync(pw, salt, p) {
  return new Promise((resolve, reject) => {
    crypto.scrypt(pw, salt, p.keylen, { N: p.N, r: p.r, p: p.p, maxmem: SCRYPT.maxmem }, (err, key) => (err ? reject(err) : resolve(key)));
  });
}

/** -> { hash: 'scrypt$N$r$p$<key b64>', salt: '<salt b64>' } */
export async function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const key = await scryptAsync(String(pw).normalize('NFC'), salt, SCRYPT);
  return { hash: ['scrypt', SCRYPT.N, SCRYPT.r, SCRYPT.p, key.toString('base64')].join('$'), salt: salt.toString('base64') };
}

export async function verifyPassword(pw, hash, saltB64) {
  const parts = String(hash || '').split('$');
  if (parts.length !== 5 || parts[0] !== 'scrypt') return false;
  const p = { N: Number(parts[1]), r: Number(parts[2]), p: Number(parts[3]), keylen: 0 };
  const salt = Buffer.from(String(saltB64 || ''), 'base64');
  const want = Buffer.from(parts[4], 'base64');
  p.keylen = want.length;
  if (!(p.N >= 1024 && p.N <= 1 << 20 && p.r >= 1 && p.r <= 32 && p.p >= 1 && p.p <= 16 && p.keylen >= 32 && salt.length >= 16)) return false;
  let got;
  try { got = await scryptAsync(String(pw).normalize('NFC'), salt, p); } catch (e) { return false; }
  return got.length === want.length && crypto.timingSafeEqual(got, want);
}

// A fixed dummy hash so that a login for a name that does not exist costs the same.
let DUMMY = null;
export async function dummyVerify(pw) {
  if (!DUMMY) DUMMY = await hashPassword('dummy-password-for-timing');
  await verifyPassword(pw, DUMMY.hash, DUMMY.salt);
  return false;
}

export function makeSessions(db, secret) {
  function hashToken(token) { return crypto.createHmac('sha256', secret).update(token).digest('hex'); }
  function ttl(kind) { return kind === 'admin' ? ADMIN_SESSION_MS : USER_SESSION_MS; }

  async function create(kind, userId) {
    const token = crypto.randomBytes(32).toString('base64url');   // 256 bits
    const now = Date.now();
    await db.query('INSERT INTO sessions (token_hash, kind, user_id, created_at, expires_at) VALUES ($1, $2, $3, $4, $5)',
      [hashToken(token), kind, userId || null, now, now + ttl(kind)]);
    return { token, maxAge: Math.floor(ttl(kind) / 1000) };
  }
  // -> { row, user (for kind 'user'), refreshed, maxAge } | null. Sliding expiry.
  async function check(kind, token) {
    if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
    const h = hashToken(token);
    const r = await db.query(
      'SELECT s.token_hash, s.user_id, s.expires_at, u.username, u.last_seen FROM sessions s LEFT JOIN users u ON u.id = s.user_id ' +
      'WHERE s.token_hash = $1 AND s.kind = $2', [h, kind]);
    const row = r.rows[0];
    if (!row) return null;
    const now = Date.now();
    if (row.expires_at <= now) { await db.query('DELETE FROM sessions WHERE token_hash = $1', [h]); return null; }
    if (kind === 'user' && !row.username) return null;
    let refreshed = false;
    const want = now + ttl(kind);
    if (want - row.expires_at > SLIDE_AFTER_MS) {
      await db.query('UPDATE sessions SET expires_at = $1 WHERE token_hash = $2', [want, h]);
      refreshed = true;
    }
    return { row, refreshed, maxAge: Math.floor(ttl(kind) / 1000) };
  }
  async function destroy(token) {
    if (typeof token === 'string' && token) await db.query('DELETE FROM sessions WHERE token_hash = $1', [hashToken(token)]);
  }
  return { create, check, destroy, hashToken };
}
