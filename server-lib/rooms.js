/* Online rooms: signalling only (introduces browsers to each other for WebRTC). Nothing about the
 * battle itself goes through the server. Contract shared with SPEC_MP.md:
 *
 *  POST /api/rooms                 {name, mode}        -> {code, peerId, token, ice}
 *  POST /api/rooms/<code>/join     {name}              -> {peerId, token, hostPeerId, mode, ice}
 *  POST /api/rooms/<code>/signal   {token, to, body}   -> {ok}
 *  GET  /api/rooms/<code>/signal?token=&since=         -> {messages:[{id, from, body}], peers:[{peerId, name}]}
 *  POST /api/rooms/<code>/state    {token, state}      -> {ok}           (host only)
 *  POST /api/rooms/<code>/leave    {token}             -> {ok}
 *
 * - Codes: 4 letters from ABCDEFGHJKMNPQRSTUVWXYZ, unique among live rooms (code is the primary key;
 *   a stale room holding a drawn code is deleted first).
 * - Tokens: 256-bit random, only SHA-256 hashes stored, scoped to one room + peer. The GET also
 *   accepts the token in an `X-BB-Token` header (keeps it out of URLs/logs); the query form works too.
 * - Names: the account username when signed in; otherwise a guest nickname (3-12 letters/digits,
 *   same reserved/rude-word filter). Peers carry `guest: true|false` so the UI can tell them apart.
 * - Capacity: 1v1 = 2, 2v2 = 4, 1v1v1 = 3 (host included). Joins are serialised per room with a
 *   row lock, so two friends joining at the same moment cannot overfill it.
 * - Locked: when the host sets state "playing" new players are refused ("locked"). A player who
 *   dropped out may REJOIN with the same name (same account if the seat was signed in): the old
 *   seat's peer row and token are replaced and the answer has `rejoin: true`. This is what SPEC_MP's
 *   "rejoin with the same code + name within 60 s" needs; the host decides what control to give back.
 * - Messages: body <= 16 KB of JSON. A poll returns messages with id > since (oldest first, max 100)
 *   and deletes the ones the client acknowledged (id <= since). Anything older than 2 minutes is
 *   deleted anyway; rooms with no request from any peer for 15 minutes are deleted with their peers
 *   and messages. Any authenticated request keeps the room alive.
 * - Limits: signalling 600 requests / 10 min / peer; create 30 and join 30 / 10 min / IP (a join
 *   limit stops strangers guessing codes); plus the general API limit for create/join. */
import crypto from 'node:crypto';

const LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ';
const CODE_RE = /^[ABCDEFGHJKMNPQRSTUVWXYZ]{4}$/;
const MODES = { '1v1': 2, '2v2': 4, '1v1v1': 3 };
const STATES = { lobby: 1, playing: 1, closed: 1 };
const BODY_MAX = 16 * 1024;
const PEER_RE = /^p[A-Za-z0-9_-]{8,16}$/;

function newCode() { let s = ''; for (let i = 0; i < 4; i++) s += LETTERS[crypto.randomInt(LETTERS.length)]; return s; }
function newPeerId() { return 'p' + crypto.randomBytes(9).toString('base64url'); }
function newToken() { return crypto.randomBytes(32).toString('base64url'); }
const sha = (t) => crypto.createHash('sha256').update(t).digest('hex');

/* Relay (TURN) settings for one player. With a Cloudflare TURN key configured, short-lived credentials are asked for
 * (valid 6 hours, kept for up to 1 hour per server instance so most joins need no extra call) and put in front of the
 * usual list. Any failure (no key, Cloudflare not answering within 3 s) simply gives the usual list. */
const TURN_TTL = 6 * 3600, TURN_KEEP_MS = 3600 * 1000;
let turnCache = null;   // { at, ice }
export async function iceFor(cfg, fetchImpl) {
  if (!cfg.cfTurnKeyId || !cfg.cfTurnToken) return cfg.ice;
  if (turnCache && Date.now() - turnCache.at < TURN_KEEP_MS && turnCache.key === cfg.cfTurnKeyId) return turnCache.ice;
  const f = fetchImpl || globalThis.fetch;
  try {
    const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 3000);
    const r = await f('https://rtc.live.cloudflare.com/v1/turn/keys/' + encodeURIComponent(cfg.cfTurnKeyId) + '/credentials/generate-ice-servers', {
      method: 'POST', signal: ctl.signal,
      headers: { Authorization: 'Bearer ' + cfg.cfTurnToken, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ttl: TURN_TTL })
    });
    clearTimeout(t);
    if (!r.ok) throw new Error('turn ' + r.status);
    const j = await r.json();
    const got = (j && Array.isArray(j.iceServers) ? j.iceServers : [])
      .filter((s) => s && s.urls && [].concat(s.urls).every((u) => typeof u === 'string' && /^(stun|stuns|turn|turns):/.test(u)))
      .map((s) => {
        // browsers refuse port 53; keep the list short (each entry costs connection time)
        const urls = [].concat(s.urls).filter((u) => !/:53(\?|$)/.test(u)).slice(0, 6);
        const o = { urls }; if (s.username) o.username = String(s.username); if (s.credential) o.credential = String(s.credential); return o;
      }).filter((s) => s.urls.length);
    if (!got.some((s) => s.urls.some((u) => /^turns?:/.test(u)))) throw new Error('turn: no relay in the answer');
    const ice = got.concat(cfg.ice).slice(0, 5);
    turnCache = { at: Date.now(), ice, key: cfg.cfTurnKeyId };
    return ice;
  } catch (e) {
    console.warn('[rooms] relay credentials not available: ' + String(e && e.message || e).slice(0, 80));
    return cfg.ice;
  }
}
export function resetTurnCache() { turnCache = null; }

export function makeRooms(d) {
  const { cfg, db, H, auth, limits, ROOM_STALE_MS } = d;
  const { HttpError } = H;
  const rate = (r) => { if (!r.ok) throw new HttpError(429, 'wait', { retryAfter: r.retryAfter }); };

  function pickName(user, raw) {
    if (user) return { name: user.name, userId: user.id };
    const n = auth.checkNickname(raw, new Set([cfg.adminUser]));
    if (!n.ok) throw new HttpError(400, n.code);
    return { name: n.name, userId: null };
  }

  // token -> peer (+ room) for this code, or 401
  async function peerFor(code, token) {
    if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token)) throw new HttpError(401, 'bad_token');
    const r = await db.query(`SELECT p.peer_id, p.name, r.host_peer, r.mode, r.state, r.last_seen
      FROM room_peers p JOIN rooms r ON r.code = p.code WHERE p.code = $1 AND p.token_hash = $2`, [code, sha(token)]);
    const row = r.rows[0];
    if (!row) throw new HttpError(401, 'bad_token');
    if (row.state === 'closed' || row.last_seen < Date.now() - ROOM_STALE_MS) throw new HttpError(404, 'gone');
    return row;
  }

  async function create(req, res, ctx, user) {
    rate(await limits.roomCreate.hit('ip:' + ctx.ip));
    const b = await H.readJson(req, 4096);
    if (!b || typeof b !== 'object' || !Object.prototype.hasOwnProperty.call(MODES, b.mode)) throw new HttpError(400, 'bad_mode');
    const who = pickName(user, b.name);
    const now = Date.now();
    const peerId = newPeerId(), token = newToken();
    for (let i = 0; i < 25; i++) {
      const code = newCode();
      const r = await db.tx([
        ["DELETE FROM rooms WHERE code = $1 AND (last_seen < $2 OR state = 'closed')", [code, now - ROOM_STALE_MS]],
        [`INSERT INTO rooms (code, host_user, host_name, host_peer, mode, created_at, last_seen, state)
          VALUES ($1, $2, $3, $4, $5, $6, $6, 'lobby') ON CONFLICT (code) DO NOTHING RETURNING code`,
        [code, who.userId, who.name, peerId, b.mode, now]],
        [`INSERT INTO room_peers (code, peer_id, name, user_id, token_hash, joined_at, last_seen)
          SELECT $1, $2, $3, $4, $5, $6, $6 WHERE EXISTS (SELECT 1 FROM rooms WHERE code = $1 AND host_peer = $2)`,
        [code, peerId, who.name, who.userId, sha(token), now]]
      ]);
      if (r[1].rows.length) return H.sendJson(res, 201, { code, peerId, token, ice: await iceFor(cfg), name: who.name });
    }
    throw new HttpError(503, 'busy');
  }

  async function join(req, res, ctx, code, user) {
    rate(await limits.roomJoin.hit('ip:' + ctx.ip));
    const b = await H.readJson(req, 4096);
    const who = pickName(user, b && b.name);
    const now = Date.now();
    const peerId = newPeerId(), token = newToken();
    const stale = now - ROOM_STALE_MS;
    const cap = "(CASE r.mode WHEN '1v1' THEN 2 WHEN '2v2' THEN 4 WHEN '1v1v1' THEN 3 ELSE 0 END)";
    // One transaction: lock the room row (serialises joins to one room), then a single statement
    // frees a same-name seat if this is an allowed rejoin and inserts the new peer. Inside one
    // statement both parts see the same snapshot, hence the "minus del" adjustments.
    const r = await db.tx([
      ['SELECT code FROM rooms WHERE code = $1 FOR UPDATE', [code]],
      [`WITH del AS (
          DELETE FROM room_peers p USING rooms r
          WHERE p.code = $1 AND r.code = p.code AND lower(p.name) = lower($3) AND p.peer_id <> r.host_peer
            AND r.state <> 'closed' AND r.last_seen >= $7
            AND ((p.user_id IS NULL AND $4::text IS NULL) OR p.user_id = $4::text)
          RETURNING p.peer_id),
        ins AS (
          INSERT INTO room_peers (code, peer_id, name, user_id, token_hash, joined_at, last_seen)
          SELECT $1, $2, $3, $4::text, $5, $6, $6 FROM rooms r
          WHERE r.code = $1 AND r.state <> 'closed' AND r.last_seen >= $7
            AND (r.state = 'lobby' OR EXISTS (SELECT 1 FROM del))
            AND NOT EXISTS (SELECT 1 FROM room_peers q WHERE q.code = $1 AND lower(q.name) = lower($3)
                            AND q.peer_id NOT IN (SELECT peer_id FROM del))
            AND (SELECT count(*) FROM room_peers q WHERE q.code = $1) - (SELECT count(*) FROM del) < ${cap}
          RETURNING peer_id)
        SELECT (SELECT count(*)::int FROM del) AS removed, (SELECT count(*)::int FROM ins) AS inserted,
          r.mode, r.host_peer FROM (SELECT 1) one LEFT JOIN rooms r ON r.code = $1`,
      [code, peerId, who.name, who.userId, sha(token), now, stale]]
    ]);
    const out = r[1].rows[0];
    if (out && out.inserted) {
      await touchRoom(code, now);
      return H.sendJson(res, 200, { peerId, token, hostPeerId: out.host_peer, mode: out.mode, ice: await iceFor(cfg), name: who.name, rejoin: out.removed > 0 });
    }
    // refused: work out why (read-only)
    const pre = (await db.query(`SELECT r.mode, r.state, r.last_seen,
        (SELECT count(*)::int FROM room_peers p WHERE p.code = r.code) AS n,
        EXISTS (SELECT 1 FROM room_peers p WHERE p.code = r.code AND lower(p.name) = lower($2)) AS same
      FROM rooms r WHERE r.code = $1`, [code, who.name])).rows[0];
    if (!pre || pre.state === 'closed' || pre.last_seen < stale) throw new HttpError(404, 'gone');
    if (pre.same) throw new HttpError(409, 'name_taken');
    if (pre.state !== 'lobby') throw new HttpError(409, 'locked');
    throw new HttpError(409, 'full');
  }

  async function touchRoom(code, now) {
    await db.query('UPDATE rooms SET last_seen = $2 WHERE code = $1', [code, now]);
  }

  async function handle(req, res, url, p, ctx, hooks) {
    const m = req.method;
    if (m !== 'GET' && m !== 'HEAD') H.checkCsrf(req);
    if (p === '/api/rooms' && m === 'POST') return create(req, res, ctx, await hooks.currentUser());
    const mm = /^\/api\/rooms\/([^/]+)\/(join|signal|state|leave)$/.exec(p);
    if (!mm) throw new HttpError(404, 'not_found');
    const code = String(mm[1]).toUpperCase();
    if (!CODE_RE.test(code)) throw new HttpError(404, 'gone');
    const action = mm[2];
    if (action === 'join') {
      if (m !== 'POST') throw new HttpError(405, 'method');
      return join(req, res, ctx, code, await hooks.currentUser());
    }

    if (action === 'signal' && m === 'GET') {
      const token = req.headers['x-bb-token'] || url.searchParams.get('token');
      const me = await peerFor(code, token);
      rate(await limits.signal.hit(me.peer_id));
      let since = Number(url.searchParams.get('since') || 0);
      if (!Number.isFinite(since) || since < 0) since = 0;
      since = Math.floor(since);
      const now = Date.now();
      const r = await db.tx([
        ['DELETE FROM signals WHERE code = $1 AND to_peer = $2 AND id <= $3', [code, me.peer_id, since]],
        ['UPDATE room_peers SET last_seen = $3 WHERE code = $1 AND peer_id = $2', [code, me.peer_id, now]],
        ['UPDATE rooms SET last_seen = $2 WHERE code = $1', [code, now]],
        ['SELECT id, from_peer, body FROM signals WHERE code = $1 AND to_peer = $2 AND id > $3 AND created_at >= $4 ORDER BY id LIMIT 100',
          [code, me.peer_id, since, now - 2 * 60 * 1000]],
        ['SELECT peer_id, name, user_id FROM room_peers WHERE code = $1 ORDER BY joined_at, peer_id', [code]]
      ]);
      return H.sendJson(res, 200, {
        messages: r[3].rows.map((x) => ({ id: Number(x.id), from: x.from_peer, body: x.body })),
        peers: r[4].rows.map((x) => ({ peerId: x.peer_id, name: x.name, guest: !x.user_id, host: x.peer_id === me.host_peer })),
        state: me.state, mode: me.mode, hostPeerId: me.host_peer
      });
    }
    if (m !== 'POST') throw new HttpError(405, 'method');
    const b = await H.readJson(req, BODY_MAX + 4096);
    if (!b || typeof b !== 'object' || Array.isArray(b)) throw new HttpError(400, 'bad_json');
    const me = await peerFor(code, b.token);
    rate(await limits.signal.hit(me.peer_id));
    const now = Date.now();

    if (action === 'signal') {
      if (typeof b.to !== 'string' || !PEER_RE.test(b.to) || b.to === me.peer_id) throw new HttpError(400, 'bad_peer');
      if (b.body === undefined) throw new HttpError(400, 'bad_body');
      const body = JSON.stringify(b.body);
      if (Buffer.byteLength(body) > BODY_MAX) throw new HttpError(413, 'too_big');
      const r = await db.tx([
        [`INSERT INTO signals (code, to_peer, from_peer, body, created_at)
          SELECT $1, $2, $3, $4::jsonb, $5 WHERE EXISTS (SELECT 1 FROM room_peers WHERE code = $1 AND peer_id = $2)
          RETURNING id`, [code, b.to, me.peer_id, body, now]],
        ['UPDATE room_peers SET last_seen = $3 WHERE code = $1 AND peer_id = $2', [code, me.peer_id, now]],
        ['UPDATE rooms SET last_seen = $2 WHERE code = $1', [code, now]]
      ]);
      if (!r[0].rows.length) throw new HttpError(404, 'no_peer');
      return H.sendJson(res, 200, { ok: true, id: Number(r[0].rows[0].id) });
    }
    if (action === 'state') {
      if (me.peer_id !== me.host_peer) throw new HttpError(403, 'not_host');
      if (typeof b.state !== 'string' || !Object.prototype.hasOwnProperty.call(STATES, b.state)) throw new HttpError(400, 'bad_state');
      if (b.state === 'closed') {
        await db.query('DELETE FROM rooms WHERE code = $1', [code]);    // peers + messages cascade
      } else {
        await db.query('UPDATE rooms SET state = $2, last_seen = $3 WHERE code = $1', [code, b.state, now]);
      }
      return H.sendJson(res, 200, { ok: true, state: b.state });
    }
    if (action === 'leave') {
      if (me.peer_id === me.host_peer) {
        await db.query('DELETE FROM rooms WHERE code = $1', [code]);    // the host leaving closes the room
      } else {
        await db.tx([
          ['DELETE FROM signals WHERE code = $1 AND (to_peer = $2 OR from_peer = $2)', [code, me.peer_id]],
          ['DELETE FROM room_peers WHERE code = $1 AND peer_id = $2', [code, me.peer_id]],
          ['UPDATE rooms SET last_seen = $2 WHERE code = $1', [code, now]]
        ]);
      }
      return H.sendJson(res, 200, { ok: true });
    }
    throw new HttpError(404, 'not_found');
  }

  return { handle, MODES, LETTERS };
}
