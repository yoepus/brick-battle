/* New for the Vercel port: first-run safety (each missing env), migrations, database-backed rate
 * limits, image caps and cache headers, export/import chunks, Vercel request helpers on/off. */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { startServer, Client } from './helpers.js';
import { makePng } from '../server-lib/png.js';
import { openDb } from '../server-lib/db.js';
import { ensureSchema, schemaStatements, MIGRATIONS } from '../server-lib/schema.js';
import { loadConfig } from '../server-lib/config.js';
import { makeLimits } from '../server-lib/ratelimit.js';

const OFF = { user: null, accounts: false, registration: false, uploads: false, online: false };
const upload = (c, png, extra = {}) => c.post('/api/parts', Object.assign({ slot: 'body', name: 'b', w: 10, h: 10, png: png.toString('base64') }, extra));

test('first-run safety: no database', async (t) => {
  const srv = await startServer({ DATABASE_URL: null });
  t.after(() => srv.stop());
  const c = srv.client();
  const me = await c.get('/api/me');
  assert.equal(me.status, 200, 'never an error status (no console error in the browser)');
  assert.deepEqual(me.json, OFF);
  const h = await c.get('/api/health');
  assert.equal(h.status, 200); assert.equal(h.json.db, 'missing');
  assert.equal((await c.post('/api/login', { name: 'x', password: 'y' })).status, 503);
  assert.equal((await c.post('/api/rooms', { name: 'zed', mode: '1v1' })).status, 503);
  assert.equal((await c.get('/')).status, 200, 'the game is still served');
});

test('first-run safety: database unreachable -> /api/me still 200 with everything off', async (t) => {
  const srv = await startServer({ DATABASE_URL: 'postgres://nobody:nothing@127.0.0.1:1/none', DB_DRIVER: 'pg' });
  t.after(() => srv.stop());
  const me = await srv.client().get('/api/me');
  assert.equal(me.status, 200);
  assert.deepEqual(me.json, Object.assign({}, OFF, { error: 'db' }));
  const h = await srv.client().get('/api/health');
  assert.equal(h.status, 503); assert.equal(h.json.db, 'error');
  assert.ok(!JSON.stringify(h.json).includes('nobody'), 'no connection details leak');
});

test('first-run safety: no SESSION_SECRET (or a short one) -> accounts and admin off, online on', async (t) => {
  for (const secret of [null, 'too-short']) {
    const srv = await startServer({ SESSION_SECRET: secret });
    try {
      const c = srv.client();
      assert.deepEqual((await c.get('/api/me')).json, { user: null, accounts: false, registration: false, uploads: false, online: true });
      const r = await c.post('/api/register', { name: 'zed', password: 'secret1', code: 'good-code' });
      assert.equal(r.status, 503); assert.equal(r.json.error, 'accounts_off');
      assert.equal((await c.post('/api/login', { name: 'zed', password: 'secret1' })).status, 503);
      assert.equal((await c.post('/api/admin/login', { name: 'boss', password: 'admin-password-123' })).status, 404);
      assert.equal((await c.get('/api/figures')).status, 401);
      assert.equal((await c.post('/api/rooms', { name: 'Zed', mode: '1v1' })).status, 201, 'guests can still host');
      assert.equal((await srv.q('SELECT count(*)::int n FROM sessions')).rows[0].n, 0);
    } finally { await srv.stop(); }
  }
});

test('first-run safety: no ADMIN_PASSWORD -> registration closed + admin off; sign-in for existing users works', async (t) => {
  const db = await openDb({ dbUrl: 'pglite:memory', dbDriver: '' });
  t.after(() => db.close());
  const full = await startServer({}, { db, keepDb: true });
  await full.client().register('early');
  await full.stop();
  for (const pw of [null, 'short']) {
    const srv = await startServer({ ADMIN_PASSWORD: pw }, { db, keepDb: true });
    try {
      const c = srv.client();
      assert.deepEqual((await c.get('/api/me')).json, { user: null, accounts: true, registration: false, uploads: true, online: true });
      const r = await c.post('/api/register', { name: 'zed', password: 'secret1', code: 'good-code' });
      assert.equal(r.status, 403); assert.equal(r.json.error, 'closed');
      assert.equal((await c.get('/api/admin/me')).status, 404);
      assert.equal((await c.post('/api/login', { name: 'early', password: 'secret1' })).status, 200);
    } finally { await srv.stop(); }
  }
});

test('no INVITE_CODES: registration open, but only with a code made in /admin', async (t) => {
  const srv = await startServer({ INVITE_CODES: null });
  t.after(() => srv.stop());
  const c = srv.client();
  assert.equal((await c.get('/api/me')).json.registration, true);
  // no codes exist yet: nobody can register
  assert.equal((await c.post('/api/register', { name: 'zed', password: 'secret1', code: 'good-code' })).json.error, 'bad_code');
  assert.equal((await c.post('/api/register', { name: 'zed', password: 'secret1', code: '' })).json.error, 'bad_code');
  const a = srv.client();
  assert.equal((await a.post('/api/admin/login', { name: 'boss', password: 'admin-password-123' })).status, 200);
  const made = await a.post('/api/admin/invites', {});
  assert.equal(made.status, 201);
  assert.match(made.json.code, /^[A-Za-z0-9_-]{8}$/);
  assert.equal((await c.post('/api/register', { name: 'zed', password: 'secret1', code: made.json.code })).status, 201);
  // revoked in /admin -> stops working for new accounts
  assert.equal((await a.del('/api/admin/invites/' + made.json.code)).status, 200);
  assert.equal((await srv.client().post('/api/register', { name: 'ocean', password: 'secret1', code: made.json.code })).json.error, 'bad_code');
});

test('config never falls back to default secrets', () => {
  const cfg = loadConfig({});
  assert.equal(cfg.sessionSecret, ''); assert.equal(cfg.adminPassword, '');
  assert.equal(cfg.accounts, false); assert.equal(cfg.admin, false); assert.equal(cfg.registration, false); assert.equal(cfg.db, false);
  assert.ok(cfg.warnings.length >= 3);
  // database variable names, in order
  assert.equal(loadConfig({ POSTGRES_URL: 'postgres://b', DATABASE_URL_UNPOOLED: 'postgres://c' }).dbVar, 'POSTGRES_URL');
  assert.equal(loadConfig({ DATABASE_URL: 'postgres://a', POSTGRES_URL: 'postgres://b' }).dbVar, 'DATABASE_URL');
  assert.equal(loadConfig({ DATABASE_URL_UNPOOLED: 'postgres://c' }).dbVar, 'DATABASE_URL_UNPOOLED');
  // rate-limit scaling test hook is ignored on Vercel
  assert.equal(loadConfig({ VERCEL: '1', BB_RATE_SCALE: '0.001' }).rateScale, 1);
  assert.equal(loadConfig({ VERCEL: '1' }).cookieSecure, true);
  // ICE servers
  assert.deepEqual(loadConfig({}).ice.map((s) => s.urls), ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478']);
  assert.deepEqual(loadConfig({ ICE_SERVERS: '[{"urls":"turn:t.example:3478","username":"u","credential":"c"}]' }).ice,
    [{ urls: 'turn:t.example:3478', username: 'u', credential: 'c' }]);
  assert.equal(loadConfig({ ICE_SERVERS: '[{"urls":"http://evil"}]' }).ice.length, 2, 'bad ICE list -> default');
});

test('migrations: idempotent, versioned, safe when two cold starts race', async () => {
  const db = await openDb({ dbUrl: 'pglite:memory', dbDriver: '' });
  try {
    assert.ok(schemaStatements().length >= 15);
    assert.equal(await ensureSchema(db), 1);
    await db.query("INSERT INTO invites (code, created_at, source) VALUES ('keep-me', 1, 'admin')");
    const [a, b] = await Promise.all([ensureSchema(db), ensureSchema(db)]);
    assert.deepEqual([a, b], [1, 1]);
    assert.equal((await db.query('SELECT count(*)::int n FROM invites')).rows[0].n, 1, 'data survives re-running the schema');
    MIGRATIONS.push({ version: 2, sql: ['ALTER TABLE users ADD COLUMN IF NOT EXISTS test_col text'] });
    try {
      assert.equal(await ensureSchema(db), 2);
      assert.equal(await ensureSchema(db), 2);
      const cols = (await db.query("SELECT column_name FROM information_schema.columns WHERE table_name = 'users' AND column_name = 'test_col'")).rows;
      assert.equal(cols.length, 1);
      assert.equal((await db.query('SELECT count(*)::int n FROM schema_version')).rows[0].n, 2);
    } finally { MIGRATIONS.pop(); }
  } finally { await db.close(); }
});

test('database-backed rate limits', async (t) => {
  const db = await openDb({ dbUrl: 'pglite:memory', dbDriver: '' });
  t.after(() => db.close());
  await ensureSchema(db);
  const L = makeLimits(db, 0.001);          // 10 min -> 600 ms windows
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  await t.test('window limit holds under parallel requests (atomic upsert)', async () => {
    const res = await Promise.all(Array.from({ length: 30 }, () => L.register.hit('ip:par')));   // limit 5
    assert.equal(res.filter((r) => r.ok).length, 5);
    assert.ok(res.filter((r) => !r.ok).every((r) => r.retryAfter >= 1));
  });
  await t.test('refused hits are not counted, and the window slides', async () => {
    const W = makeLimits(db, 1 / 3600);      // register: 5 per hour -> 5 per second
    for (let i = 0; i < 5; i++) assert.ok((await W.register.hit('ip:s')).ok);
    for (let i = 0; i < 20; i++) assert.equal((await W.register.hit('ip:s')).ok, false);
    await sleep(1100);
    // 1.1 s later the previous window still weighs (1 - 0.1) * 5 = 4.5 -> 0 more allowed, then it fades
    await sleep(1000);
    assert.ok((await W.register.hit('ip:s')).ok, 'allowed again once the old window has slid away');
  });
  await t.test('login lock is shared by all instances (two limiters, one table)', async () => {
    const L1 = makeLimits(db, 1), L2 = makeLimits(db, 1);
    for (let i = 0; i < 5; i++) await L1.login.fail('user:shared');
    for (let i = 0; i < 5; i++) await L2.login.fail('user:shared');
    const c = await L1.login.check('user:shared');
    assert.equal(c.ok, false); assert.ok(c.retryAfter >= 59 && c.retryAfter <= 60);
    await L2.login.success('user:shared');
    assert.equal((await L1.login.check('user:shared')).ok, true);
  });
  await t.test('parallel failures cannot skip the lock', async () => {
    await Promise.all(Array.from({ length: 25 }, () => L.login.fail('user:burst')));
    const row = (await db.query("SELECT strikes FROM rate WHERE key = 'login:user:burst'")).rows[0];
    assert.equal(row.strikes, 2, '25 failures = two full sets of 10 = two lockouts');
  });
  await t.test('expired rows are swept', async () => {
    const srv = await startServer();
    try {
      await srv.client().get('/api/me');
      await srv.q('UPDATE rate SET expires_at = 1');
      await srv.ctx.sweep();
      assert.equal((await srv.q('SELECT count(*)::int n FROM rate')).rows[0].n, 0);
    } finally { await srv.stop(); }
  });
  await t.test('a client cannot spoof its IP on the real dev server (headers overwritten)', async () => {
    const { createDevServer } = await import('../dev/server.mjs');
    const dev = await createDevServer({ env: { DATABASE_URL: 'pglite:memory', SESSION_SECRET: 'q'.repeat(40), ADMIN_PASSWORD: 'admin-password-123', INVITE_CODES: 'good-code' }, quiet: true });
    const addr = await dev.listen(0, '127.0.0.1');
    try {
      const base = 'http://127.0.0.1:' + addr.port;
      for (let i = 0; i < 5; i++) await new Client(base, { ip: '1.2.3.' + i }).post('/api/register', { name: 'sp' + i, password: 'secret1', code: 'nope' });
      const r = await new Client(base, { ip: '9.9.9.9' }).post('/api/register', { name: 'spx', password: 'secret1', code: 'good-code' });
      assert.equal(r.status, 429, 'all five came from 127.0.0.1 whatever X-Forwarded-For said');
    } finally { await dev.close(); await dev.handler.ctx.close(); }
  });
});

test('images: caps, cache headers, owner-only', async (t) => {
  const srv = await startServer({ MAX_TOTAL_IMAGE_MB: '1', MAX_PARTS_PER_USER: '50' });
  t.after(() => srv.stop());
  const A = srv.client(); const ua = await A.register('pic_a');
  const B = srv.client(); await B.register('pic_b');

  await t.test('cache headers + ETag revalidation without bytes', async () => {
    const png = makePng(20, 20);
    const up = await upload(A, png);
    assert.equal(up.status, 201);
    const url = '/api/img/' + up.json.part.id + '?v=' + up.json.part.rev;
    const r = await A.get(url);
    assert.equal(r.status, 200);
    assert.equal(r.headers['cache-control'], 'private, max-age=31536000, immutable');
    assert.equal(r.headers.etag, '"' + up.json.part.rev + '"');
    assert.equal(r.headers['content-type'], 'image/png');
    assert.match(r.headers['content-security-policy'], /sandbox/);
    const again = await A.get(url, { headers: { 'If-None-Match': r.headers.etag } });
    assert.equal(again.status, 304); assert.equal(again.body.length, 0);
    assert.equal((await B.get(url)).status, 404);
    assert.equal((await B.get(url, { headers: { 'If-None-Match': r.headers.etag } })).status, 404, 'no 304 leak to others');
    assert.equal((await B.get('/api/img/' + ua.id + '/' + up.json.part.id)).status, 404);
    const dup = await upload(A, png, { id: up.json.part.id });
    assert.equal(dup.status, 409, 'ids are never reused by an upload'); assert.equal(dup.json.error, 'exists');
  });
  await t.test('400 KB per image', async () => {
    const big = (await import('node:zlib')).default;
    const crypto = (await import('node:crypto')).default;
    const { chunk, SIG } = await import('../server-lib/png.js');
    const w = 400, h = 300, raw = crypto.randomBytes(h * (1 + w * 4));
    for (let y = 0; y < h; y++) raw[y * (1 + w * 4)] = 0;
    const ih = makePng(w, h).subarray(8, 8 + 25);
    const noise = Buffer.concat([SIG, ih, chunk('IDAT', big.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
    assert.ok(noise.length > 400 * 1024);
    assert.equal((await upload(A, noise)).status, 413);
  });
  await t.test('global cap MAX_TOTAL_IMAGE_MB -> 507 site_full, nothing stored', async () => {
    const crypto = (await import('node:crypto')).default;
    const zlib = (await import('node:zlib')).default;
    const { chunk, SIG } = await import('../server-lib/png.js');
    const noisy = (seed) => {
      const w = 300, h = 300, raw = crypto.randomBytes(h * (1 + w * 4));
      for (let y = 0; y < h; y++) raw[y * (1 + w * 4)] = 0;
      const ih = makePng(w, h).subarray(8, 8 + 25);
      return Buffer.concat([SIG, ih, chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
    };
    let status = 0, n = 0;
    for (let i = 0; i < 6 && status !== 507; i++) { const r = await upload(B, noisy(i)); status = r.status; if (r.status === 201) n++; }
    assert.equal(status, 507);
    const tot = (await srv.q('SELECT coalesce(sum(bytes),0)::bigint b FROM images')).rows[0].b;
    assert.ok(tot <= 1024 * 1024, 'total stays under the cap: ' + tot);
    assert.equal((await B.get('/api/parts')).json.items.length, n, 'no orphan part rows');
  });
  await t.test('per-kind total size cap keeps list responses under the 4.5 MB function limit', async () => {
    const C = srv.client(); await C.register('hoarder');
    const pad = 'x'.repeat(250 * 1024);
    let last;
    for (let i = 0; i < 16; i++) { last = await C.put('/api/scenes/s' + i, { name: 's', pad }); if (last.status !== 200) break; }
    assert.equal(last.status, 409); assert.equal(last.json.error, 'too_many');
    const list = await C.get('/api/scenes');
    assert.ok(list.body.length < 4 * 1024 * 1024);
  });
});

test('import in chunks; request body limit', async (t) => {
  const srv = await startServer();
  t.after(() => srv.stop());
  const c = srv.client(); await c.register('chunky');
  const parts = Array.from({ length: 3 }, (_, i) => ({ id: 'p' + i, slot: 'body', name: 'x', w: 10, h: 10, png: makePng(10, 10, { seed: i }).toString('base64') }));
  let total = 0;
  for (const chunkParts of [parts.slice(0, 2), parts.slice(2)]) {
    const r = await c.post('/api/import', { format: 'brickbattle-export', version: 1, parts: chunkParts, figures: [], scenes: [] });
    assert.equal(r.status, 200); total += r.json.parts;
  }
  assert.equal(total, 3);
  const huge = await c.req('POST', '/api/import', { raw: Buffer.alloc(4.6 * 1024 * 1024, 32), headers: { 'Content-Type': 'application/json' } });
  assert.equal(huge.status, 413, 'over the 4.5 MB platform limit');
  const big = await c.req('POST', '/api/import', { raw: '{"format":"brickbattle-export","version":1,"pad":"' + 'x'.repeat(4.2 * 1024 * 1024) + '"}', headers: { 'Content-Type': 'application/json' } });
  assert.equal(big.status, 413, 'over the 4 MB import chunk limit');
});

test('Vercel request helpers off: raw body streams work the same', async (t) => {
  const srv = await startServer({}, { helpers: false });
  t.after(() => srv.stop());
  const c = srv.client(); await c.register('rawbody');
  assert.equal((await c.put('/api/figures/f1', { name: 'Rex' })).status, 200);
  assert.equal((await c.req('PUT', '/api/figures/f2', { raw: '{bad', headers: { 'Content-Type': 'application/json' } })).status, 400);
  assert.equal((await c.req('PUT', '/api/scenes/s', { raw: Buffer.alloc(2 * 1024 * 1024, 32), headers: { 'Content-Type': 'application/json' } })).status, 413);
  assert.equal((await upload(c, makePng(8, 8))).status, 201);
});

test('catch-all fallback: a rewritten URL with ?path= still routes', async (t) => {
  const srv = await startServer();
  t.after(() => srv.stop());
  const c = srv.client();
  let r = await c.get('/api/[...path]?path=me');
  assert.equal(r.status, 200); assert.equal(r.json.accounts, true);
  r = await c.get('/api/index?path=me');
  assert.equal(r.status, 200); assert.equal(r.json.accounts, true);
  // deep paths (two and more segments), as vercel.json rewrites them
  r = await c.get('/api/index?path=admin/me');
  assert.equal(r.status, 200); assert.equal(r.json.admin, false);
  assert.equal((await c.post('/api/index?path=admin/login', { name: 'boss', password: 'admin-password-123' })).status, 200);
  assert.equal((await c.get('/api/index?path=admin/me')).json.admin, true);
  assert.equal((await c.get('/api/index?path=rooms/ABCD/signal')).status, 401);
  // vercel.json sends every /api/* path to the one function
  const vj = JSON.parse(fs.readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'));
  assert.ok(vj.rewrites.some((w) => w.source === '/api/(.*)' && w.destination === '/api/index?path=$1'));
  assert.ok(fs.existsSync(new URL('../api/index.js', import.meta.url)));
});
