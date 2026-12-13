/* Ported from the parked server's test/accounts.test.js: same checks, now against the Vercel
 * handler on PGlite (database-backed sessions and rate limits). */
import test from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from './helpers.js';

test('accounts, sessions, CSRF, rate limits', async (t) => {
  const srv = await startServer();
  t.after(() => srv.stop());

  await t.test('register needs a valid invite code', async () => {
    const c = srv.client();
    let r = await c.post('/api/register', { name: 'zed', password: 'secret1' });
    assert.equal(r.status, 400); assert.equal(r.json.error, 'bad_code');
    r = await c.post('/api/register', { name: 'zed', password: 'secret1', code: 'nope-nope' });
    assert.equal(r.json.error, 'bad_code');
    r = await c.post('/api/register', { name: 'zed', password: 'secret1', code: 'good-code' });
    assert.equal(r.status, 201); assert.equal(r.json.user.name, 'zed');
    r = await c.get('/api/me');
    assert.equal(r.json.user.name, 'zed');
  });

  await t.test('a revoked invite code no longer works', async () => {
    await srv.q("UPDATE invites SET revoked = true WHERE code = 'second-code'");
    const r = await srv.client().post('/api/register', { name: 'ivy', password: 'secret1', code: 'second-code' });
    assert.equal(r.json.error, 'bad_code');
  });

  await t.test('duplicate, invalid, reserved and rude usernames are refused', async () => {
    const cases = [['ZED', 'name_taken'], ['zed', 'name_taken'], ['ab', 'bad_name'], ['seventeen_chars_x', 'bad_name'],
      ['has space', 'bad_name'], ['dash-name', 'bad_name'], ['émile', 'bad_name'], ['admin', 'bad_name'], ['root', 'bad_name'],
      ['moderator', 'bad_name'], ['boss', 'bad_name'], ['fuck_you', 'rude_name'], ['big_poop', 'rude_name'], ['5h1t', 'rude_name']];
    for (const [name, code] of cases) {
      const r = await srv.client().post('/api/register', { name, password: 'secret1', code: 'good-code' });
      assert.equal(r.json && r.json.error, code, name);
    }
    const r = await srv.client().post('/api/register', { name: 'okname', password: '12345', code: 'good-code' });
    assert.equal(r.json.error, 'short_key');
  });

  await t.test('username is stored lowercase, password hashed with scrypt', async () => {
    const c = srv.client();
    const u = await c.register('Max_99', 'pass99x');
    assert.equal(u.name, 'max_99');
    const row = (await srv.q('SELECT * FROM users WHERE username = $1', ['max_99'])).rows[0];
    assert.match(row.pass_hash, /^scrypt\$16384\$8\$1\$[A-Za-z0-9+/=]{88}$/);
    assert.match(row.pass_salt, /^[A-Za-z0-9+/=]{24}$/);
    assert.ok(!row.pass_hash.includes('pass99x'));
    const cols = (await srv.q("SELECT column_name FROM information_schema.columns WHERE table_name = 'users'")).rows.map((x) => x.column_name);
    assert.deepEqual(cols.sort(), ['created_at', 'id', 'last_seen', 'pass_hash', 'pass_salt', 'username']);   // nothing identifying
  });

  await t.test('login right and wrong', async () => {
    const c = srv.client();
    let r = await c.post('/api/login', { name: 'max_99', password: 'wrong!!' });
    assert.equal(r.status, 401); assert.equal(r.json.error, 'wrong_key');
    r = await c.post('/api/login', { name: 'nobody_here', password: 'whatever' });
    assert.equal(r.status, 401); assert.equal(r.json.error, 'wrong_key');      // same answer: no user enumeration
    r = await c.post('/api/login', { name: 'MAX_99', password: 'pass99x' });
    assert.equal(r.status, 200); assert.equal(r.json.user.name, 'max_99');
    r = await c.get('/api/me');
    assert.equal(r.json.user.name, 'max_99');
  });

  await t.test('session cookie flags (http and https)', async () => {
    const c = srv.client();
    const r = await c.post('/api/login', { name: 'max_99', password: 'pass99x' });
    const sc = r.setCookie.find((x) => x.startsWith('bb_sid='));
    assert.ok(sc, 'cookie set');
    assert.match(sc, /HttpOnly/); assert.match(sc, /SameSite=Lax/); assert.match(sc, /Path=\//); assert.match(sc, /Max-Age=2592000/);
    assert.doesNotMatch(sc, /Secure/);
    const token = decodeURIComponent(sc.split(';')[0].slice(7));
    assert.match(token, /^[A-Za-z0-9_-]{43}$/);                                // 32 random bytes
    const rows = (await srv.q('SELECT token_hash FROM sessions')).rows;
    assert.ok(rows.length > 0 && rows.every((x) => x.token_hash !== token && /^[0-9a-f]{64}$/.test(x.token_hash)), 'only hashes stored');
    const s = srv.client({ proto: 'https' });
    const r2 = await s.post('/api/login', { name: 'max_99', password: 'pass99x' });
    assert.match(r2.setCookie.find((x) => x.startsWith('bb_sid=')), /; Secure/);
  });

  await t.test('sliding expiry: an old session is pushed to 30 days on use', async () => {
    const c = srv.client();
    await c.post('/api/login', { name: 'max_99', password: 'pass99x' });
    const h = srv.ctx.sessions().hashToken(decodeURIComponent(c.jar.bb_sid));
    await srv.q('UPDATE sessions SET expires_at = $1 WHERE token_hash = $2', [Date.now() + 1000 * 3600, h]);
    const r = await c.get('/api/figures');
    assert.equal(r.status, 200);
    assert.ok(r.setCookie.some((x) => x.startsWith('bb_sid=')), 'cookie refreshed');
    const exp = (await srv.q('SELECT expires_at FROM sessions WHERE token_hash = $1', [h])).rows[0].expires_at;
    assert.ok(exp > Date.now() + 29 * 24 * 3600 * 1000);
    await srv.q('UPDATE sessions SET expires_at = $1 WHERE token_hash = $2', [Date.now() - 1, h]);
    const r2 = await c.get('/api/me');
    assert.equal(r2.json.user, null, 'expired session is refused');
  });

  await t.test('CSRF: custom header, JSON type and same origin required', async () => {
    const c = srv.client();
    await c.post('/api/login', { name: 'max_99', password: 'pass99x' });
    const fig = { name: 'Rex', team: 'blue', slots: {} };
    let r = await c.put('/api/figures/f1', fig, { csrf: false });
    assert.equal(r.status, 403); assert.equal(r.json.error, 'csrf');
    r = await c.req('PUT', '/api/figures/f1', { raw: JSON.stringify(fig), headers: { 'Content-Type': 'text/plain' } });
    assert.equal(r.status, 415);
    r = await c.req('PUT', '/api/figures/f1', { raw: 'name=Rex', headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
    assert.equal(r.status, 415);
    r = await c.put('/api/figures/f1', fig, { headers: { Origin: 'https://evil.example' } });
    assert.equal(r.status, 403); assert.equal(r.json.error, 'origin');
    r = await c.post('/api/logout', {}, { csrf: false });
    assert.equal(r.status, 403, 'logout also needs the header');
    r = await c.put('/api/figures/f1', fig, { headers: { Origin: srv.base } });
    assert.equal(r.status, 200);
    r = await c.post('/api/login', { name: 'max_99', password: 'pass99x' }, { csrf: false });
    assert.equal(r.status, 403, 'login needs the header too');
    // state-changing routes need the session cookie
    r = await c.put('/api/figures/f2', fig, { cookies: false });
    assert.equal(r.status, 401);
  });

  await t.test('logout deletes the session', async () => {
    const c = srv.client();
    await c.post('/api/login', { name: 'max_99', password: 'pass99x' });
    const old = c.jar.bb_sid;
    const r = await c.post('/api/logout', {});
    assert.equal(r.status, 200);
    assert.ok(r.setCookie.some((x) => /^bb_sid=;/.test(x) && /Max-Age=0/.test(x)));
    c.jar.bb_sid = old;                         // replay the old cookie
    assert.equal((await c.get('/api/me')).json.user, null);
    assert.equal((await c.get('/api/figures')).status, 401);
  });

  await t.test('register is limited to 5 per hour per IP', async () => {
    const c = srv.client();
    for (let i = 0; i < 5; i++) await c.post('/api/register', { name: 'rl_' + i, password: 'secret1', code: 'bad-code' });
    const r = await c.post('/api/register', { name: 'rl_x', password: 'secret1', code: 'good-code' });
    assert.equal(r.status, 429); assert.equal(r.json.error, 'wait'); assert.ok(Number(r.headers['retry-after']) > 0);
    const other = srv.client();
    assert.equal((await other.post('/api/register', { name: 'rl_y', password: 'secret1', code: 'good-code' })).status, 201);
  });

  await t.test('login lockout per username across IPs, and per IP across usernames', async () => {
    await srv.client().register('victim', 'right-pw');
    for (let i = 0; i < 10; i++) {
      const r = await srv.client().post('/api/login', { name: 'victim', password: 'bad' + i });
      assert.equal(r.status, 401);
    }
    let r = await srv.client().post('/api/login', { name: 'victim', password: 'right-pw' });
    assert.equal(r.status, 429, 'username locked even from a fresh IP and with the right password');
    assert.ok(Number(r.headers['retry-after']) >= 1);
    const ipC = srv.client();
    for (let i = 0; i < 10; i++) await ipC.post('/api/login', { name: 'spray_' + i, password: 'x' });
    r = await ipC.post('/api/login', { name: 'max_99', password: 'pass99x' });
    assert.equal(r.status, 429, 'IP locked');
    r = await srv.client().post('/api/login', { name: 'max_99', password: 'pass99x' });
    assert.equal(r.status, 200, 'other IPs unaffected');
  });

  await t.test('general API limit: 600 requests / 10 min / user', async () => {
    const c = srv.client();
    await c.register('busy_kid');
    let last;
    for (let i = 0; i < 600; i++) last = await c.get('/api/figures');
    assert.equal(last.status, 200);
    last = await c.get('/api/figures');
    assert.equal(last.status, 429);
  });
});

test('login back-off doubles (time-scaled limits)', async (t) => {
  // BB_RATE_SCALE=0.002: window 1.2 s, first lock 120 ms, second 240 ms, ...
  const srv = await startServer({ BB_RATE_SCALE: '0.002' });
  t.after(() => srv.stop());
  await srv.client().register('slowpoke', 'right-pw');
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  async function burn() {
    const c = srv.client();
    const fails = [];
    for (let i = 0; i < 10; i++) fails.push(c.post('/api/login', { name: 'slowpoke', password: 'nope' + i }));
    await Promise.all(fails);
  }
  await burn();
  let r = await srv.client().post('/api/login', { name: 'slowpoke', password: 'right-pw' });
  assert.equal(r.status, 429);
  await sleep(160);
  await burn();                                   // second strike: lock is now 240 ms
  await sleep(160);
  r = await srv.client().post('/api/login', { name: 'slowpoke', password: 'right-pw' });
  assert.equal(r.status, 429, 'still locked after the first lock length: back-off grew');
  await sleep(200);
  r = await srv.client().post('/api/login', { name: 'slowpoke', password: 'right-pw' });
  assert.equal(r.status, 200, 'unlocked after the doubled lock');
});
