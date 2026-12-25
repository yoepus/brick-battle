/* Brick Battle API as ONE plain (req, res) handler: accounts, sessions, saved data, part images,
 * export/import, admin and the online-room signalling. api/index.js wraps it for Vercel;
 * dev/server.mjs and the tests mount the same handler.
 *
 * createHandler(env, { db }) -> handler(req, res) with handler.ctx for tests.
 * The database is opened lazily, the schema is applied once per cold start (memoised promise),
 * and expired sessions / rate rows / rooms / signals are swept at most once a minute per instance. */
import crypto from 'node:crypto';
import { loadConfig } from './config.js';
import { openDb } from './db.js';
import { ensureSchema } from './schema.js';
import * as H from './http.js';
import * as auth from './auth.js';
import { makeLimits } from './ratelimit.js';
import { validatePng } from './png.js';
import { ID_RE, DOC_MAX, SCENE_MAX, MAX_FIGURES, MAX_SCENES, KIND_TOTAL_MAX, isObj, optStr, validateDoc, decodeB64 } from './validate.js';
import { makeRooms } from './rooms.js';
import { makeAdmin } from './admin.js';

const { HttpError } = H;
export const USER_COOKIE = 'bb_sid';
const IMPORT_MAX = 4 * 1024 * 1024;          // one import chunk (Vercel's request limit is 4.5 MB)
const ROOM_STALE_MS = 15 * 60 * 1000;
const SIGNAL_TTL_MS = 2 * 60 * 1000;
const SWEEP_EVERY_MS = 60 * 1000;

export function createHandler(env = process.env, opts = {}) {
  const cfg = loadConfig(env);
  if (!opts.quiet) for (const w of cfg.warnings) console.warn('[config] ' + w);

  let db = opts.db || null;
  let dbP = null;
  let readyP = null;
  let schemaVersion = 0;
  let lastSweep = 0;
  let limits = null, sessions = null, rooms = null, admin = null;

  async function getDb() {
    if (db) return db;
    if (!dbP) dbP = openDb(cfg).then((d) => { db = d; return d; }, (e) => { dbP = null; throw e; });
    return dbP;
  }
  // Once per cold start: open the database, apply the schema, seed / rotate invite codes.
  function ready() {
    if (!readyP) {
      readyP = (async () => {
        const d = await getDb();
        schemaVersion = await ensureSchema(d);
        limits = makeLimits(d, cfg.rateScale);
        sessions = cfg.sessionSecret ? auth.makeSessions(d, cfg.sessionSecret) : null;
        await seedInvites(d);
        rooms = makeRooms({ cfg, db: d, H, auth, limits, ROOM_STALE_MS });
        admin = makeAdmin({ cfg, db: d, H, auth, limits, sessions: () => sessions, rmUser, listDocs, partPublic, sendImage, setSessionCookie, clearCookie });
        return d;
      })().catch((e) => { readyP = null; throw e; });
    }
    return readyP;
  }

  // Codes from INVITE_CODES are seeded; an env code that was removed from INVITE_CODES is revoked
  // (rotation = edit INVITE_CODES and redeploy). Codes revoked in /admin stay revoked.
  async function seedInvites(d) {
    const now = Date.now();
    for (const c of cfg.inviteCodes) {
      await d.query("INSERT INTO invites (code, created_at, source) VALUES ($1, $2, 'env') ON CONFLICT (code) DO NOTHING", [c, now]);
    }
    await d.query("UPDATE invites SET revoked = true WHERE source = 'env' AND NOT revoked AND NOT (code = ANY($1::text[]))", [cfg.inviteCodes]);
  }

  async function sweep(force) {
    const now = Date.now();
    if (!force && now - lastSweep < SWEEP_EVERY_MS) return;
    lastSweep = now;
    await db.tx([
      ['DELETE FROM sessions WHERE expires_at < $1', [now]],
      ['DELETE FROM rate WHERE expires_at < $1', [now]],
      ["DELETE FROM rooms WHERE last_seen < $1 OR (state = 'closed' AND last_seen < $2)", [now - ROOM_STALE_MS, now - SIGNAL_TTL_MS]],
      ['DELETE FROM signals WHERE created_at < $1', [now - SIGNAL_TTL_MS]]
    ]);
  }

  // ------------------------------------------------------------ helpers
  function setSessionCookie(req, res, name, token, maxAge, p) {
    H.appendCookie(res, H.cookie(name, token, { maxAge, path: p || '/', secure: cfg.cookieSecure || H.isHttps(req) }));
  }
  function clearCookie(req, res, name, p) {
    H.appendCookie(res, H.cookie(name, '', { maxAge: 0, path: p || '/', secure: cfg.cookieSecure || H.isHttps(req) }));
  }
  function partPublic(p) {
    return { id: p.id, slot: p.slot, name: p.name, assetId: null, w: p.w, h: p.h, builtin: false,
      createdAt: p.createdAt, rev: p.rev, bytes: p.bytes };
  }
  function parseJson(s) { try { return JSON.parse(s); } catch (e) { return null; } }
  async function listDocs(owner, kind) {
    const r = await db.query('SELECT json FROM docs WHERE owner = $1 AND kind = $2 ORDER BY updated_at DESC', [owner, kind]);
    return r.rows.map((x) => parseJson(x.json)).filter(Boolean);
  }
  async function getDoc(owner, kind, id) {
    const r = await db.query('SELECT json FROM docs WHERE owner = $1 AND kind = $2 AND id = $3', [owner, kind, id]);
    return r.rows[0] ? parseJson(r.rows[0].json) : null;
  }
  async function docExists(owner, kind, id) {
    return (await db.query('SELECT 1 FROM docs WHERE owner = $1 AND kind = $2 AND id = $3', [owner, kind, id])).rows.length > 0;
  }
  async function putDoc(owner, kind, id, obj) {
    await db.query(`INSERT INTO docs (owner, kind, id, json, updated_at) VALUES ($1, $2, $3, $4, $5)
      ON CONFLICT (owner, kind, id) DO UPDATE SET json = EXCLUDED.json, updated_at = EXCLUDED.updated_at`,
    [owner, kind, id, JSON.stringify(obj), Date.now()]);
  }
  // count and total bytes of one kind, not counting `exceptId`
  async function kindUsage(owner, kind, exceptId) {
    const r = await db.query('SELECT count(*)::int AS n, coalesce(sum(octet_length(json)), 0)::bigint AS b FROM docs WHERE owner = $1 AND kind = $2 AND id <> $3',
      [owner, kind, exceptId || '']);
    return { n: r.rows[0].n, bytes: Number(r.rows[0].b) };
  }
  async function rmUser(userId) {
    await db.query('DELETE FROM users WHERE id = $1', [userId]);   // cascades to docs, images, sessions
  }
  function rateOr429(r) { if (!r.ok) throw new HttpError(429, 'wait', { retryAfter: r.retryAfter }); }

  async function userFromCookies(cookies) {
    if (!sessions) return null;
    const token = cookies[USER_COOKIE];
    if (!token) return null;
    const s = await sessions.check('user', token);
    if (!s) return null;
    return { id: s.row.user_id, name: s.row.username, lastSeen: s.row.last_seen, session: s, token };
  }

  function meFlags(user) {
    return {
      user: user ? { id: user.id, name: user.name } : null,
      accounts: cfg.accounts,
      registration: cfg.registration,
      uploads: cfg.accounts && cfg.allowUploads,
      online: cfg.online
    };
  }
  const OFF = { user: null, accounts: false, registration: false, uploads: false, online: false };

  // ------------------------------------------------------------ images
  async function sendImage(req, res, ownerId, partId) {
    const d = await getDoc(ownerId, 'parts', partId);
    if (!d) throw new HttpError(404, 'not_found');
    // ids are never reused and every re-upload gets a new rev (the URL carries ?v=rev), so the
    // rev is a strong validator: a revalidation never has to read the bytes.
    const etag = '"' + String(d.rev || 'x').replace(/[^A-Za-z0-9_-]/g, '') + '"';
    res.setHeader('ETag', etag);
    res.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Content-Disposition', 'inline; filename="part.png"');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    if (req.headers['if-none-match'] === etag) { res.statusCode = 304; return res.end(); }
    const r = await db.query('SELECT png FROM images WHERE owner = $1 AND id = $2', [ownerId, partId]);
    if (!r.rows[0]) { res.removeHeader('ETag'); res.removeHeader('Cache-Control'); throw new HttpError(404, 'not_found'); }
    const buf = r.rows[0].png;
    res.statusCode = 200;
    res.setHeader('Content-Length', buf.length);
    res.end(req.method === 'HEAD' ? undefined : buf);
  }

  // Validate + store one part image. Throws HttpError. Used by upload and import.
  async function addPart(userId, b, fromImport) {
    if (!isObj(b)) throw new HttpError(400, 'bad_doc');
    const meta = { slot: b.slot, name: b.name, w: b.w, h: b.h };
    if (validateDoc('parts', meta) || typeof b.slot !== 'string') throw new HttpError(400, 'bad_doc');
    const raw = decodeB64(b.png, cfg.maxUploadBytes);
    if (!raw) throw new HttpError(fromImport ? 400 : 413, typeof b.png === 'string' && b.png.length > cfg.maxUploadBytes * 1.4 ? 'too_big' : 'not_png');
    const v = validatePng(raw, { maxBytes: cfg.maxUploadBytes, maxDim: 600 });
    if (!v.ok) throw new HttpError(v.code === 'too_big' ? 413 : 400, v.code === 'too_big' ? 'too_big' : 'bad_image', { why: v.code });
    let id = b.id;
    if (id !== undefined && id !== null) {
      if (typeof id !== 'string' || !ID_RE.test(id)) throw new HttpError(400, 'bad_id');
    } else id = crypto.randomUUID();
    const exists = await docExists(userId, 'parts', id);
    if (exists && !fromImport) throw new HttpError(409, 'exists');
    const part = {
      id, slot: b.slot.slice(0, 20), name: typeof b.name === 'string' ? b.name.slice(0, 40) : '',
      w: Math.round(Number(b.w) || v.width), h: Math.round(Number(b.h) || v.height),
      createdAt: Number.isFinite(b.createdAt) && b.createdAt > 0 ? Math.floor(b.createdAt) : Date.now(),
      rev: crypto.randomBytes(6).toString('base64url'), bytes: v.png.length, builtin: false, assetId: null
    };
    const now = Date.now();
    let r;
    if (exists) {
      r = await db.query(`UPDATE images SET png = $3, bytes = $4::int, w = $5::int, h = $6::int
        WHERE owner = $1 AND id = $2 AND (SELECT coalesce(sum(bytes), 0) FROM images) - bytes + $4::int <= $7::bigint RETURNING id`,
      [userId, id, v.png, v.png.length, v.width, v.height, cfg.maxTotalImageBytes]);
      if (!r.rows.length) {
        const has = await db.query('SELECT 1 FROM images WHERE owner = $1 AND id = $2', [userId, id]);
        if (has.rows.length) throw new HttpError(507, 'site_full');
        // the doc existed without its image (should not happen): fall through to an insert
      }
    }
    if (!r || !r.rows.length) {
      r = await db.query(`INSERT INTO images (owner, id, png, bytes, w, h, created_at)
        SELECT $1::text, $2::text, $3::bytea, $4::int, $5::int, $6::int, $7::bigint
        WHERE (SELECT count(*) FROM images WHERE owner = $1::text) < $8::int
          AND (SELECT coalesce(sum(bytes), 0) FROM images) + $4::int <= $9::bigint
        ON CONFLICT (owner, id) DO NOTHING RETURNING id`,
      [userId, id, v.png, v.png.length, v.width, v.height, now, cfg.maxPartsPerUser, cfg.maxTotalImageBytes]);
      if (!r.rows.length) {
        const c = await db.query('SELECT count(*)::int AS n FROM images WHERE owner = $1', [userId]);
        if (c.rows[0].n >= cfg.maxPartsPerUser) throw new HttpError(409, 'too_many');
        throw new HttpError(507, 'site_full');
      }
    }
    try { await putDoc(userId, 'parts', id, part); } catch (e) {
      if (!exists) await db.query('DELETE FROM images WHERE owner = $1 AND id = $2', [userId, id]).catch(() => {});
      throw e;
    }
    return part;
  }

  async function exportUser(userId) {
    const parts = (await listDocs(userId, 'parts')).map(partPublic);
    return {
      format: 'brickbattle-export', version: 1, exportedAt: Date.now(),
      // Image bytes are NOT inline (a Vercel response is capped at 4.5 MB): the client fetches
      // each /api/img/<id> and writes the usual export file with parts[].png filled in.
      images: 'separate',
      parts, figures: await listDocs(userId, 'figures'), scenes: await listDocs(userId, 'scenes'),
      settings: await getDoc(userId, 'settings', 'main')
    };
  }

  async function importUser(userId, b) {
    if (!isObj(b) || b.format !== 'brickbattle-export' || b.version !== 1) throw new HttpError(400, 'bad_file');
    const out = { ok: true, parts: 0, figures: 0, scenes: 0, settings: false, skipped: 0 };
    const arr = (k) => (Array.isArray(b[k]) ? b[k] : []);
    if (arr('parts').length > 5000 || arr('figures').length > 5000 || arr('scenes').length > 5000) throw new HttpError(413, 'too_big');
    for (const p of arr('parts')) {
      if (!cfg.allowUploads) { out.skipped++; continue; }
      try { await addPart(userId, p, true); out.parts++; } catch (e) { if (e instanceof HttpError) out.skipped++; else throw e; }
    }
    for (const kind of ['figures', 'scenes']) {
      for (const d of arr(kind)) {
        if (!isObj(d) || typeof d.id !== 'string' || !ID_RE.test(d.id) || validateDoc(kind, d)) { out.skipped++; continue; }
        const u = await kindUsage(userId, kind, d.id);
        const existed = await docExists(userId, kind, d.id);
        if ((!existed && u.n >= (kind === 'scenes' ? MAX_SCENES : MAX_FIGURES)) || u.bytes + Buffer.byteLength(JSON.stringify(d)) > KIND_TOTAL_MAX) { out.skipped++; continue; }
        await putDoc(userId, kind, d.id, d); out[kind]++;
      }
    }
    // Settings carry the game progress (stars, coins, finished missions). They are taken from the
    // file when the account has none yet, or when the file holds MORE stars than the account
    // (moving a player in from another device); progress is never replaced by less.
    if (isObj(b.settings) && !validateDoc('settings', b.settings)) {
      const stars = (o) => { const n = Number(o && o.progress && o.progress.stars); return Number.isFinite(n) ? n : 0; };
      const cur = await getDoc(userId, 'settings', 'main');
      if (!cur || stars(b.settings) > stars(cur)) { await putDoc(userId, 'settings', 'main', b.settings); out.settings = true; }
    }
    return out;
  }

  // ------------------------------------------------------------ routing
  function routePath(req, url) {
    let p = url.pathname;
    // vercel.json rewrites /api/<anything> to /api/index?path=<anything>. Depending on the platform
    // the function sees the original URL or the rewritten one; when it is the rewritten one,
    // rebuild the path from the `path` parameter.
    if (!/^\/api\/./.test(p) || p === '/api/index' || p.includes('[')) {
      const parts = url.searchParams.getAll('path');
      if (parts.length) p = '/api/' + parts.join('/');
    }
    return p;
  }

  async function api(req, res, url, p, ctx) {
    const m = req.method;
    if (p === '/api/health' && m === 'GET') {
      const out = { ok: true, db: cfg.db ? 'ok' : 'missing', schema: 0, accounts: cfg.accounts, registration: cfg.registration,
        admin: cfg.admin, online: cfg.online, uploads: cfg.accounts && cfg.allowUploads };
      out.relay = !!(cfg.cfTurnKeyId && cfg.cfTurnToken);   // true = a relay is set up for players who cannot connect directly
      // Names only (never values), to make a missing or mis-named database setting easy to spot.
      if (cfg.dbVar) out.dbVar = cfg.dbVar;
      else out.dbHint = Object.keys(process.env).filter((n) => /(DATABASE|POSTGRES|PG|NEON)/i.test(n)).sort().slice(0, 30);
      if (cfg.db) {
        try { await ready(); out.schema = schemaVersion; out.driver = db.driver; } catch (e) {
          console.error('[db]', e && e.message); out.ok = false; out.db = 'error';
        }
      }
      return H.sendJson(res, out.ok ? 200 : 503, out);
    }
    // First-run safety: /api/me always answers 200 so the client never logs an error, and with no
    // database (or a broken one) it simply says "no accounts, no online" -> plain guest play.
    if (p === '/api/me' && m === 'GET' && !cfg.db) return H.sendJson(res, 200, OFF);
    if (!cfg.db) throw new HttpError(503, 'no_db');
    try { await ready(); } catch (e) {
      console.error('[db]', e && e.message);
      if (p === '/api/me' && m === 'GET') return H.sendJson(res, 200, Object.assign({}, OFF, { error: 'db' }));
      throw new HttpError(503, 'db');
    }
    await sweep(false);

    if (p.startsWith('/api/admin/')) return admin.handle(req, res, url, p, ctx);
    if (p === '/api/rooms' || p.startsWith('/api/rooms/')) {
      return rooms.handle(req, res, url, p, ctx, {
        currentUser: async () => {
          const u = await userFromCookies(H.parseCookies(req));
          rateOr429(await limits.api.hit(u ? 'u:' + u.id : 'ip:' + ctx.ip));
          return u;
        }
      });
    }

    const cookies = H.parseCookies(req);
    const user = await userFromCookies(cookies);
    if (user && user.session.refreshed) setSessionCookie(req, res, USER_COOKIE, user.token, user.session.maxAge);
    if (user && Date.now() - user.lastSeen > 60000) await db.query('UPDATE users SET last_seen = $1 WHERE id = $2', [Date.now(), user.id]);

    // general limit: per user when signed in, else per IP
    rateOr429(await limits.api.hit(user ? 'u:' + user.id : 'ip:' + ctx.ip));
    const mutating = m !== 'GET' && m !== 'HEAD';
    if (mutating) H.checkCsrf(req);
    const need = () => { if (!user) throw new HttpError(401, 'signin'); return user; };

    if (p === '/api/me' && m === 'GET') return H.sendJson(res, 200, meFlags(user));

    // ---- accounts
    const accountRoute = ['/api/register', '/api/login', '/api/logout'].includes(p) || p === '/api/me';
    if (accountRoute && !cfg.accounts) throw new HttpError(503, 'accounts_off');
    if (p === '/api/register' && m === 'POST') {
      rateOr429(await limits.register.hit('ip:' + ctx.ip));
      if (!cfg.registration) throw new HttpError(403, 'closed');
      const b = await H.readJson(req, 4096);
      const un = auth.checkUsername(b.name, new Set([cfg.adminUser]));
      if (!un.ok) throw new HttpError(400, un.code);
      const pw = auth.checkPassword(b.password);
      if (!pw.ok) throw new HttpError(400, pw.code);
      const code = typeof b.code === 'string' ? b.code.trim() : '';
      const inv = /^[A-Za-z0-9_-]{4,64}$/.test(code) ? (await db.query('SELECT revoked FROM invites WHERE code = $1', [code])).rows[0] : null;
      if (!inv || inv.revoked) throw new HttpError(400, 'bad_code');
      if ((await db.query('SELECT 1 FROM users WHERE username = $1', [un.name])).rows.length) throw new HttpError(409, 'name_taken');
      const hp = await auth.hashPassword(b.password);
      const id = crypto.randomUUID();
      const now = Date.now();
      try {
        await db.tx([
          ['INSERT INTO users (id, username, pass_hash, pass_salt, created_at, last_seen) VALUES ($1, $2, $3, $4, $5, $5)', [id, un.name, hp.hash, hp.salt, now]],
          ['UPDATE invites SET uses = uses + 1 WHERE code = $1', [code]]
        ]);
      } catch (e) {
        if (e && (e.code === '23505' || /unique|duplicate/i.test(String(e.message)))) throw new HttpError(409, 'name_taken');
        throw e;
      }
      const s = await sessions.create('user', id);
      if (user) await sessions.destroy(user.token);
      setSessionCookie(req, res, USER_COOKIE, s.token, s.maxAge);
      return H.sendJson(res, 201, { user: { id, name: un.name } });
    }
    if (p === '/api/login' && m === 'POST') {
      const b = await H.readJson(req, 4096);
      const name = typeof b.name === 'string' ? b.name.trim().toLowerCase().slice(0, 32) : '';
      const pw = typeof b.password === 'string' ? b.password : '';
      const kIp = 'ip:' + ctx.ip, kUser = 'user:' + name;
      const [a, c] = await Promise.all([limits.login.check(kIp), limits.login.check(kUser)]);
      if (!a.ok || !c.ok) throw new HttpError(429, 'wait', { retryAfter: Math.max(a.retryAfter, c.retryAfter) });
      const row = name ? (await db.query('SELECT id, username, pass_hash, pass_salt FROM users WHERE username = $1', [name])).rows[0] : null;
      const good = row && pw.length <= 200 ? await auth.verifyPassword(pw, row.pass_hash, row.pass_salt) : await auth.dummyVerify(pw.slice(0, 200));
      if (!good) {
        await limits.login.fail(kIp); await limits.login.fail(kUser);
        throw new HttpError(401, 'wrong_key');
      }
      await limits.login.success(kUser);
      const s = await sessions.create('user', row.id);
      if (user) await sessions.destroy(user.token);
      await db.query('UPDATE users SET last_seen = $1 WHERE id = $2', [Date.now(), row.id]);
      setSessionCookie(req, res, USER_COOKIE, s.token, s.maxAge);
      return H.sendJson(res, 200, { user: { id: row.id, name: row.username } });
    }
    if (p === '/api/logout' && m === 'POST') {
      if (cookies[USER_COOKIE]) await sessions.destroy(cookies[USER_COOKIE]);
      clearCookie(req, res, USER_COOKIE);
      return H.sendJson(res, 200, { ok: true });
    }
    if (p === '/api/me' && m === 'DELETE') {
      const u = need();
      const b = await H.readJson(req, 4096);
      const k = 'user:' + u.name;
      const lc = await limits.login.check(k);
      if (!lc.ok) throw new HttpError(429, 'wait', { retryAfter: lc.retryAfter });
      const row = (await db.query('SELECT pass_hash, pass_salt FROM users WHERE id = $1', [u.id])).rows[0];
      if (!row || typeof b.password !== 'string' || !(await auth.verifyPassword(b.password, row.pass_hash, row.pass_salt))) {
        await limits.login.fail(k);
        throw new HttpError(401, 'wrong_key');
      }
      if (b.confirm !== 'delete') throw new HttpError(400, 'confirm');
      await rmUser(u.id);
      clearCookie(req, res, USER_COOKIE);
      return H.sendJson(res, 200, { ok: true });
    }

    // ---- images
    let mm = /^\/api\/img\/([^/]+)(?:\/([^/]+))?$/.exec(p);
    if (mm && (m === 'GET' || m === 'HEAD')) {
      const u = need();
      const ownerId = mm[2] ? mm[1] : u.id;
      const partId = mm[2] || mm[1];
      if (!ID_RE.test(ownerId) || !ID_RE.test(partId)) throw new HttpError(404, 'not_found');
      if (ownerId !== u.id) throw new HttpError(404, 'not_found');     // owner only (battles are peer-to-peer)
      return sendImage(req, res, ownerId, partId);
    }

    // ---- settings
    if (p === '/api/settings') {
      const u = need();
      if (m === 'GET') return H.sendJson(res, 200, { settings: await getDoc(u.id, 'settings', 'main') });
      if (m === 'PUT') {
        const b = await H.readJson(req, DOC_MAX + 1024);
        const err = validateDoc('settings', b);
        if (err) throw new HttpError(err === 'too_big' ? 413 : 400, err);
        await putDoc(u.id, 'settings', 'main', b);
        return H.sendJson(res, 200, { settings: b });
      }
    }

    // ---- export / import
    if (p === '/api/export' && m === 'GET') {
      const u = need();
      const body = Buffer.from(JSON.stringify(await exportUser(u.id)));
      if (body.length > IMPORT_MAX) throw new HttpError(413, 'too_big');
      res.statusCode = 200;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Content-Disposition', 'attachment; filename="brickbattle-' + u.name + '.json"');
      res.setHeader('Content-Length', body.length);
      return res.end(body);
    }
    if (p === '/api/import' && m === 'POST') {
      const u = need();
      rateOr429(await limits.imports.hit('u:' + u.id));
      const b = await H.readJson(req, IMPORT_MAX);
      return H.sendJson(res, 200, await importUser(u.id, b));
    }

    // ---- part upload
    if (p === '/api/parts' && m === 'POST') {
      const u = need();
      if (!cfg.allowUploads) throw new HttpError(403, 'uploads_off');
      rateOr429(await limits.uploads.hit('u:' + u.id));
      const b = await H.readJson(req, Math.ceil(cfg.maxUploadBytes / 3) * 4 + 16 * 1024);
      const part = await addPart(u.id, b, false);
      return H.sendJson(res, 201, { part: partPublic(part) });
    }

    // ---- document collections
    mm = /^\/api\/(parts|figures|scenes)(?:\/([^/]+))?$/.exec(p);
    if (mm) {
      const u = need();
      const kind = mm[1];
      let id = mm[2];
      if (id !== undefined) {
        try { id = decodeURIComponent(id); } catch (e) { throw new HttpError(404, 'not_found'); }
        if (!ID_RE.test(id)) throw new HttpError(404, 'not_found');
      }
      if (m === 'GET' && id === undefined) {
        const list = await listDocs(u.id, kind);
        return H.sendJson(res, 200, { items: kind === 'parts' ? list.map(partPublic) : list });
      }
      if (m === 'GET') {
        const d = await getDoc(u.id, kind, id);
        if (!d) throw new HttpError(404, 'not_found');
        return H.sendJson(res, 200, { item: kind === 'parts' ? partPublic(d) : d });
      }
      if (m === 'PUT' && id !== undefined) {
        const b = await H.readJson(req, (kind === 'scenes' ? SCENE_MAX : DOC_MAX) + 1024);
        if (!isObj(b)) throw new HttpError(400, 'bad_doc');
        if (kind === 'parts') {
          // only name/slot of an existing part can change; the image and server fields cannot
          const d = await getDoc(u.id, 'parts', id);
          if (!d) throw new HttpError(404, 'not_found');
          if (!optStr(b.name, 40) || !optStr(b.slot, 20)) throw new HttpError(400, 'bad_doc');
          if (typeof b.name === 'string') d.name = b.name;
          if (typeof b.slot === 'string') d.slot = b.slot;
          await putDoc(u.id, 'parts', id, d);
          return H.sendJson(res, 200, { item: partPublic(d) });
        }
        const doc = Object.assign({}, b, { id });
        const err = validateDoc(kind, doc);
        if (err) throw new HttpError(err === 'too_big' ? 413 : 400, err);
        const use = await kindUsage(u.id, kind, id);
        if (!(await docExists(u.id, kind, id)) && use.n >= (kind === 'scenes' ? MAX_SCENES : MAX_FIGURES)) throw new HttpError(409, 'too_many');
        if (use.bytes + Buffer.byteLength(JSON.stringify(doc)) > KIND_TOTAL_MAX) throw new HttpError(409, 'too_many');
        await putDoc(u.id, kind, id, doc);
        return H.sendJson(res, 200, { item: doc });
      }
      if (m === 'DELETE' && id !== undefined) {
        if (kind === 'parts') {
          await db.tx([['DELETE FROM docs WHERE owner = $1 AND kind = $2 AND id = $3', [u.id, kind, id]],
            ['DELETE FROM images WHERE owner = $1 AND id = $2', [u.id, id]]]);
        } else await db.query('DELETE FROM docs WHERE owner = $1 AND kind = $2 AND id = $3', [u.id, kind, id]);
        return H.sendJson(res, 200, { ok: true });
      }
      throw new HttpError(405, 'method');
    }
    throw new HttpError(404, 'not_found');
  }

  async function handler(req, res) {
    H.securityHeaders(res, H.isHttps(req));
    let url;
    try { url = new URL(req.url, 'http://localhost'); } catch (e) { res.statusCode = 400; return res.end(); }
    const p = routePath(req, url);
    const ctx = { ip: H.clientIp(req) };
    try {
      if (!p.startsWith('/api/')) throw new HttpError(404, 'not_found');
      await api(req, res, url, p, ctx);
    } catch (err) {
      if (!res.headersSent) H.sendError(res, err);
      else { try { res.destroy(); } catch (e) { /* ignore */ } }
    }
  }

  handler.ctx = {
    cfg,
    ready,
    db: () => db,
    sessions: () => sessions,
    limits: () => limits,
    sweep: () => sweep(true),
    close: async () => { if (db && !opts.db) await db.close(); }
  };
  return handler;
}
