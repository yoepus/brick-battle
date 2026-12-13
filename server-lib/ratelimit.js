/* Database-backed rate limits (functions are stateless, so counters live in the `rate` table).
 * Each check is ONE atomic SQL statement, so parallel requests on different instances cannot
 * slip past a limit by racing a read-then-write.
 *
 * Window limiter: sliding-window estimate (previous window weighted by how much of it still
 *   overlaps + the current window). A refused request is NOT counted (as in the parked server),
 *   so a client that keeps hammering is let back in as soon as its rate drops.
 * Login limiter: per key counts FAILED tries in a 10 minute window; the 10th failure locks the key
 *   for 1 min, each further lockout doubles (2, 4, 8 ... capped at 24 h); the strike count decays
 *   after 24 h without failures. While locked, the password is not checked.
 * IP addresses live only in these rows and disappear when the row expires (at most 24 h after
 * the last failure for login keys, 2 windows for the rest). */

const MIN = 60 * 1000, HOUR = 60 * MIN;

function windowSql() {
  // $1 key, $2 cost, $3 now, $4 window ms, $5 limit
  const e = '($3 - r.window_start)';
  const prev = `(CASE WHEN ${e} >= 2 * $4 THEN 0 WHEN ${e} >= $4 THEN r.count ELSE r.prev_count END)`;
  const start = `(CASE WHEN ${e} >= 2 * $4 THEN $3 WHEN ${e} >= $4 THEN r.window_start + $4 ELSE r.window_start END)`;
  const base = `(CASE WHEN ${e} >= $4 THEN 0 ELSE r.count END)`;
  const est = `(${prev}::float8 * GREATEST(0, 1 - ($3 - ${start})::float8 / $4::float8) + ${base})`;
  return `INSERT INTO rate AS r (key, count, prev_count, window_start, expires_at)
    SELECT $1, $2, 0, $3, $3 + 2 * $4 WHERE $2 <= $5
    ON CONFLICT (key) DO UPDATE SET
      prev_count = ${prev}, window_start = ${start}, count = ${base} + $2, expires_at = ${start} + 2 * $4
    WHERE ${est} + $2 <= $5
    RETURNING r.count`;
}
// Every parameter gets an explicit type (Postgres cannot infer "unknown <= unknown").
function typed(sql, types) { return sql.replace(/\$(\d)(?![\d:])/g, (m, n) => '$' + n + '::' + types[Number(n) - 1]); }
const WINDOW_SQL = typed(windowSql(), ['text', 'int', 'bigint', 'bigint', 'int']);

function loginFailSql() {
  // $1 key, $2 now, $3 window, $4 limit, $5 base lock, $6 max lock, $7 decay
  const s0 = '(CASE WHEN r.last_fail > 0 AND $2 - r.last_fail > $7 THEN 0 ELSE r.strikes END)';
  const c1 = '(CASE WHEN $2 - r.window_start < $3 THEN r.count + 1 ELSE 1 END)';
  const ws = '(CASE WHEN $2 - r.window_start < $3 THEN r.window_start ELSE $2 END)';
  const hit = `(${c1} >= $4)`;
  const lock = `(CASE WHEN ${hit} THEN $2 + LEAST($6::float8, $5::float8 * power(2, ${s0}))::bigint ELSE r.lock_until END)`;
  return `INSERT INTO rate AS r (key, count, window_start, strikes, lock_until, last_fail, expires_at)
    VALUES ($1, CASE WHEN 1 >= $4 THEN 0 ELSE 1 END, $2, CASE WHEN 1 >= $4 THEN 1 ELSE 0 END,
            CASE WHEN 1 >= $4 THEN $2 + $5 ELSE 0 END, $2, $2 + $7 + $6)
    ON CONFLICT (key) DO UPDATE SET
      count = CASE WHEN ${hit} THEN 0 ELSE ${c1} END,
      window_start = ${ws},
      strikes = CASE WHEN ${hit} THEN ${s0} + 1 ELSE ${s0} END,
      lock_until = ${lock},
      last_fail = $2,
      expires_at = GREATEST(${lock}, $2 + $7)
    RETURNING r.lock_until`;
}
const LOGIN_FAIL_SQL = typed(loginFailSql(), ['text', 'bigint', 'bigint', 'int', 'bigint', 'bigint', 'bigint']);

export function makeLimits(db, scale = 1) {
  const S = (ms) => Math.max(1, Math.round(ms * scale));

  function windowLimiter(prefix, limit, windowMs) {
    return {
      async hit(key, cost = 1) {
        const k = prefix + ':' + key;
        const now = Date.now();
        const r = await db.query(WINDOW_SQL, [k, cost, now, windowMs, limit]);
        if (r.rows.length) return { ok: true, retryAfter: 0 };
        const cur = await db.query('SELECT window_start FROM rate WHERE key = $1', [k]);
        const ws = cur.rows[0] ? cur.rows[0].window_start : now;
        return { ok: false, retryAfter: Math.max(1, Math.ceil((ws + windowMs - now) / 1000)) };
      },
      async reset(key) { await db.query('DELETE FROM rate WHERE key = $1', [prefix + ':' + key]); }
    };
  }

  function loginLimiter(o) {
    return {
      async check(key) {
        const r = await db.query('SELECT lock_until FROM rate WHERE key = $1', ['login:' + key]);
        const now = Date.now();
        const lu = r.rows[0] ? r.rows[0].lock_until : 0;
        return lu > now ? { ok: false, retryAfter: Math.ceil((lu - now) / 1000) } : { ok: true, retryAfter: 0 };
      },
      async fail(key) {
        await db.query(LOGIN_FAIL_SQL, ['login:' + key, Date.now(), o.windowMs, o.limit, o.baseLockMs, o.maxLockMs, o.decayMs]);
      },
      async success(key) { await db.query('DELETE FROM rate WHERE key = $1', ['login:' + key]); }
    };
  }

  return {
    login: loginLimiter({ limit: 10, windowMs: S(10 * MIN), baseLockMs: S(MIN), maxLockMs: S(24 * HOUR), decayMs: S(24 * HOUR) }),
    register: windowLimiter('reg', 5, S(HOUR)),            // per IP, every attempt counts
    uploads: windowLimiter('up', 60, S(HOUR)),             // per user
    imports: windowLimiter('imp', 100, S(HOUR)),           // per user, per import CHUNK (see README)
    api: windowLimiter('api', 600, S(10 * MIN)),           // per user (or per IP when signed out)
    signal: windowLimiter('sig', 600, S(10 * MIN)),        // per room peer
    roomCreate: windowLimiter('rc', 30, S(10 * MIN)),      // per IP
    roomJoin: windowLimiter('rj', 30, S(10 * MIN))         // per IP (stops guessing battle codes)
  };
}
