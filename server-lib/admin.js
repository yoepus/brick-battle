/* /api/admin/*: the parent's admin API (the page itself is the static public/admin/).
 * Separate session (cookie bb_admin, Path=/api/admin, 12 h sliding), credentials from
 * ADMIN_USER / ADMIN_PASSWORD compared in constant time. A user session never grants admin access.
 * Off (404 admin_disabled) unless SESSION_SECRET and ADMIN_PASSWORD (10+ chars) are set.
 * Every admin action is written to admin_log (no IP addresses). */
import crypto from 'node:crypto';
import { ID_RE } from './validate.js';

const ADMIN_COOKIE = 'bb_admin';
const ADMIN_PATH = '/api/admin';

export function makeAdmin(d) {
  const { cfg, db, H, auth, limits } = d;
  const { HttpError } = H;
  const key = crypto.randomBytes(32);
  const digest = (s) => crypto.createHmac('sha256', key).update(String(s)).digest();
  const wantUser = digest(cfg.adminUser);
  const wantPw = digest(cfg.adminPassword || crypto.randomBytes(16).toString('hex'));
  // A value pasted into a settings page can pick up a space or line break at either end, or quotes
  // around it. The password is also accepted without those (it must still be 10+ characters).
  const tidy = (v) => String(v).trim().replace(/^(["'])(.*)\1$/, '$2').trim();
  const pwTidy = tidy(cfg.adminPassword || '');
  const wantPwTidy = digest(pwTidy.length >= 10 ? pwTidy : crypto.randomBytes(16).toString('hex'));
  const rate = (r) => { if (!r.ok) throw new HttpError(429, 'wait', { retryAfter: r.retryAfter }); };

  async function log(action, target, detail) {
    await db.query('INSERT INTO admin_log (at, action, target, detail) VALUES ($1, $2, $3, $4)',
      [Date.now(), action, target || null, detail ? String(detail).slice(0, 500) : null]);
  }
  async function current(req, res) {
    const c = H.parseCookies(req)[ADMIN_COOKIE];
    const s = c ? await d.sessions().check('admin', c) : null;
    if (s && s.refreshed) d.setSessionCookie(req, res, ADMIN_COOKIE, c, s.maxAge, ADMIN_PATH);
    return s ? { token: c } : null;
  }
  async function userById(uid) {
    if (!ID_RE.test(uid)) return null;
    return (await db.query('SELECT id, username FROM users WHERE id = $1', [uid])).rows[0] || null;
  }

  async function handle(req, res, url, p, ctx) {
    const m = req.method;
    if (!cfg.admin) throw new HttpError(404, 'admin_disabled');
    rate(await limits.api.hit('admin-ip:' + ctx.ip));
    if (m !== 'GET' && m !== 'HEAD') H.checkCsrf(req);

    if (p === '/api/admin/login' && m === 'POST') {
      const kIp = 'admin-ip:' + ctx.ip, kAll = 'admin';
      const [a, b2] = await Promise.all([limits.login.check(kIp), limits.login.check(kAll)]);
      if (!a.ok || !b2.ok) throw new HttpError(429, 'wait', { retryAfter: Math.max(a.retryAfter, b2.retryAfter) });
      const b = await H.readJson(req, 4096);
      const okUser = crypto.timingSafeEqual(digest(String((b && b.name) || '').trim().toLowerCase()), wantUser);
      const typed = String((b && b.password) || '');
      const okPw = crypto.timingSafeEqual(digest(typed), wantPw) || crypto.timingSafeEqual(digest(typed.trim()), wantPwTidy);
      if (!(okUser && okPw)) {
        // Which part was wrong, for the site owner's function log. No values are written.
        console.warn('[admin] sign-in refused: name ' + (okUser ? 'ok' : 'wrong') + ', password ' + (okPw ? 'ok' : 'wrong') +
          (okPw ? '' : ', length ' + (typed.trim().length === pwTidy.length ? 'same as' : 'differs from') + ' the stored one'));
        await limits.login.fail(kIp); await limits.login.fail(kAll);
        throw new HttpError(401, 'wrong_key');
      }
      await limits.login.success(kIp);
      const s = await d.sessions().create('admin', null);
      d.setSessionCookie(req, res, ADMIN_COOKIE, s.token, s.maxAge, ADMIN_PATH);
      await log('login', null, null);
      return H.sendJson(res, 200, { ok: true });
    }
    const me = await current(req, res);
    if (p === '/api/admin/me' && m === 'GET') return H.sendJson(res, 200, { admin: !!me });
    if (!me) throw new HttpError(401, 'signin');
    if (p === '/api/admin/logout' && m === 'POST') {
      await d.sessions().destroy(me.token);
      d.clearCookie(req, res, ADMIN_COOKIE, ADMIN_PATH);
      return H.sendJson(res, 200, { ok: true });
    }
    if (p === '/api/admin/users' && m === 'GET') {
      const r = await db.query(`SELECT u.id, u.username, u.created_at, u.last_seen,
          (SELECT count(*)::int FROM docs x WHERE x.owner = u.id AND x.kind = 'parts') AS parts,
          (SELECT count(*)::int FROM docs x WHERE x.owner = u.id AND x.kind = 'figures') AS figures,
          (SELECT coalesce(sum(bytes), 0)::bigint FROM images i WHERE i.owner = u.id) AS image_bytes
        FROM users u ORDER BY u.created_at`);
      const tot = await db.query('SELECT coalesce(sum(bytes), 0)::bigint AS b, count(*)::int AS n FROM images');
      return H.sendJson(res, 200, {
        users: r.rows.map((u) => ({ id: u.id, name: u.username, created: u.created_at, lastSeen: u.last_seen, parts: u.parts, figures: u.figures, imageBytes: Number(u.image_bytes) })),
        images: { count: tot.rows[0].n, bytes: Number(tot.rows[0].b), maxBytes: cfg.maxTotalImageBytes }
      });
    }
    let mm = /^\/api\/admin\/users\/([^/]+)(\/password|\/parts|\/parts\/[^/]+)?$/.exec(p);
    if (mm) {
      const uid = mm[1];
      const u = await userById(uid);
      if (!u) throw new HttpError(404, 'not_found');
      const sub = mm[2] || '';
      if (sub === '' && m === 'DELETE') {
        await d.rmUser(uid);
        await log('delete_user', u.username, uid);
        return H.sendJson(res, 200, { ok: true });
      }
      if (sub === '/password' && m === 'POST') {
        const b = await H.readJson(req, 4096);
        const c = auth.checkPassword(b && b.password);
        if (!c.ok) throw new HttpError(400, c.code);
        const hp = await auth.hashPassword(b.password);
        await db.tx([
          ['UPDATE users SET pass_hash = $1, pass_salt = $2 WHERE id = $3', [hp.hash, hp.salt, uid]],
          ['DELETE FROM sessions WHERE user_id = $1', [uid]]            // signs the user out everywhere
        ]);
        await log('reset_password', u.username, uid);
        return H.sendJson(res, 200, { ok: true });
      }
      if (sub === '/parts' && m === 'GET') {
        return H.sendJson(res, 200, { parts: (await d.listDocs(uid, 'parts')).map(d.partPublic) });
      }
      if (sub.startsWith('/parts/') && m === 'DELETE') {
        const pid = sub.slice(7);
        if (!ID_RE.test(pid)) throw new HttpError(404, 'not_found');
        await db.tx([
          ["DELETE FROM docs WHERE owner = $1 AND kind = 'parts' AND id = $2", [uid, pid]],
          ['DELETE FROM images WHERE owner = $1 AND id = $2', [uid, pid]]
        ]);
        await log('delete_image', u.username, pid);
        return H.sendJson(res, 200, { ok: true });
      }
      throw new HttpError(405, 'method');
    }
    mm = /^\/api\/admin\/img\/([^/]+)\/([^/]+)$/.exec(p);
    if (mm && m === 'GET') {
      if (!ID_RE.test(mm[1]) || !ID_RE.test(mm[2])) throw new HttpError(404, 'not_found');
      return d.sendImage(req, res, mm[1], mm[2]);
    }
    if (p === '/api/admin/invites' && m === 'GET') {
      const r = await db.query('SELECT * FROM invites ORDER BY created_at DESC');
      return H.sendJson(res, 200, { invites: r.rows.map((i) => ({ code: i.code, created: i.created_at, source: i.source, revoked: !!i.revoked, uses: i.uses })) });
    }
    if (p === '/api/admin/invites' && m === 'POST') {
      const b = await H.readJson(req, 4096);
      const code = b && typeof b.code === 'string' && b.code.trim() ? b.code.trim() : crypto.randomBytes(6).toString('base64url');
      if (!/^[A-Za-z0-9_-]{4,64}$/.test(code)) throw new HttpError(400, 'bad_code');
      const r = await db.query("INSERT INTO invites (code, created_at, source) VALUES ($1, $2, 'admin') ON CONFLICT (code) DO NOTHING RETURNING code", [code, Date.now()]);
      if (!r.rows.length) throw new HttpError(409, 'exists');
      await log('create_invite', code);
      return H.sendJson(res, 201, { code });
    }
    mm = /^\/api\/admin\/invites\/([A-Za-z0-9_-]{4,64})$/.exec(p);
    if (mm && m === 'DELETE') {
      await db.query('UPDATE invites SET revoked = true WHERE code = $1', [mm[1]]);
      await log('revoke_invite', mm[1]);
      return H.sendJson(res, 200, { ok: true });
    }
    if (p === '/api/admin/rooms' && m === 'GET') {
      const r = await db.query(`SELECT r.code, r.host_name, r.mode, r.state, r.created_at, r.last_seen,
          coalesce((SELECT json_agg(json_build_object('name', p.name, 'guest', p.user_id IS NULL) ORDER BY p.joined_at)
            FROM room_peers p WHERE p.code = r.code), '[]'::json) AS peers
        FROM rooms r ORDER BY r.created_at DESC LIMIT 200`);
      return H.sendJson(res, 200, { rooms: r.rows.map((x) => ({ code: x.code, host: x.host_name, mode: x.mode, state: x.state, created: x.created_at, lastSeen: x.last_seen, peers: x.peers })) });
    }
    mm = /^\/api\/admin\/rooms\/([A-Z]{4})$/.exec(p);
    if (mm && m === 'DELETE') {
      await db.query('DELETE FROM rooms WHERE code = $1', [mm[1]]);
      await log('close_room', mm[1]);
      return H.sendJson(res, 200, { ok: true });
    }
    if (p === '/api/admin/log' && m === 'GET') {
      const r = await db.query('SELECT id, at, action, target, detail FROM admin_log ORDER BY id DESC LIMIT 200');
      return H.sendJson(res, 200, { log: r.rows });
    }
    throw new HttpError(404, 'not_found');
  }
  return { handle };
}
