/* Ported from the parked server's test/admin_misc.test.js. Admin lives at /api/admin/* now
 * (page: static /admin), the /ws stub is gone (battles are browser-to-browser; see rooms.test.js),
 * and static files come from public/ with the vercel.json headers. */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { startServer, Client } from './helpers.js';
import { makePng } from '../server-lib/png.js';
import { CSP } from '../server-lib/http.js';

async function adminClient(srv) {
  const a = srv.client();
  const r = await a.post('/api/admin/login', { name: 'boss', password: 'admin-password-123' });
  assert.equal(r.status, 200);
  const sc = r.setCookie.find((x) => x.startsWith('bb_admin='));
  assert.match(sc, /Path=\/api\/admin/); assert.match(sc, /HttpOnly/); assert.match(sc, /SameSite=Lax/);
  return a;
}

test('admin', async (t) => {
  const srv = await startServer();
  t.after(() => srv.stop());
  const kid = srv.client(); const uk = await kid.register('kiddo', 'kid-pass');
  const up = await kid.post('/api/parts', { slot: 'hat', name: 'hat 1', w: 10, h: 10, png: makePng(10, 10).toString('base64') });
  const partId = up.json.part.id;

  await t.test('non-admin cannot reach admin routes', async () => {
    for (const [m, p] of [['GET', '/api/admin/users'], ['GET', '/api/admin/invites'], ['GET', '/api/admin/log'],
      ['GET', '/api/admin/users/' + uk.id + '/parts'], ['GET', '/api/admin/img/' + uk.id + '/' + partId],
      ['DELETE', '/api/admin/users/' + uk.id], ['POST', '/api/admin/users/' + uk.id + '/password'], ['POST', '/api/admin/invites']]) {
      const r = await kid.req(m, p, m === 'GET' ? {} : { json: { password: 'hacked1' } });
      assert.equal(r.status, 401, m + ' ' + p);
    }
    // a user's session token used as the admin cookie does not work either
    const forged = srv.client(); forged.jar.bb_admin = kid.jar.bb_sid;
    assert.equal((await forged.get('/api/admin/users')).status, 401);
    assert.equal((await forged.get('/api/admin/me')).json.admin, false);
    const bad = await srv.client().post('/api/admin/login', { name: 'boss', password: 'guess' });
    assert.equal(bad.status, 401);
    const asKid = await srv.client().post('/api/admin/login', { name: 'kiddo', password: 'kid-pass' });
    assert.equal(asKid.status, 401);
    // the admin page itself is a static shell (no data without a session)
    const page = await srv.client().get('/admin');
    assert.equal(page.status, 200); assert.match(page.body.toString(), /Brick Battle admin/);
    assert.ok(!page.body.toString().includes('kiddo'));
  });

  await t.test('admin lists users and views images', async () => {
    const a = await adminClient(srv);
    const u = (await a.get('/api/admin/users')).json.users.find((x) => x.name === 'kiddo');
    assert.equal(u.parts, 1);
    const parts = (await a.get('/api/admin/users/' + uk.id + '/parts')).json.parts;
    assert.equal(parts[0].id, partId);
    const img = await a.get('/api/admin/img/' + uk.id + '/' + partId);
    assert.equal(img.status, 200); assert.ok(img.body.equals(makePng(10, 10)));
  });

  await t.test('admin mutations need the CSRF header', async () => {
    const a = await adminClient(srv);
    const r = await a.req('DELETE', '/api/admin/users/' + uk.id + '/parts/' + partId, { json: {}, csrf: false });
    assert.equal(r.status, 403);
  });

  await t.test('admin can reset a password (and the user is signed out)', async () => {
    const a = await adminClient(srv);
    const r = await a.post('/api/admin/users/' + uk.id + '/password', { password: 'new-kid-pass' });
    assert.equal(r.status, 200);
    assert.equal((await kid.get('/api/me')).json.user, null, 'old session ended');
    assert.equal((await srv.client().post('/api/login', { name: 'kiddo', password: 'kid-pass' })).status, 401);
    assert.equal((await kid.post('/api/login', { name: 'kiddo', password: 'new-kid-pass' })).status, 200);
  });

  await t.test('admin can delete an image', async () => {
    const a = await adminClient(srv);
    assert.equal((await a.del('/api/admin/users/' + uk.id + '/parts/' + partId)).status, 200);
    assert.equal((await kid.get('/api/img/' + partId)).status, 404);
    assert.equal((await srv.q('SELECT count(*)::int n FROM images WHERE owner = $1 AND id = $2', [uk.id, partId])).rows[0].n, 0);
  });

  await t.test('admin can create and revoke invite codes', async () => {
    const a = await adminClient(srv);
    const r = await a.post('/api/admin/invites', { code: 'party-2027' });
    assert.equal(r.status, 201);
    assert.equal((await srv.client().post('/api/register', { name: 'newbie', password: 'secret1', code: 'party-2027' })).status, 201);
    assert.equal((await a.del('/api/admin/invites/party-2027')).status, 200);
    assert.equal((await srv.client().post('/api/register', { name: 'newbie2', password: 'secret1', code: 'party-2027' })).json.error, 'bad_code');
    const rnd = await a.post('/api/admin/invites', {});
    assert.match(rnd.json.code, /^[A-Za-z0-9_-]{8}$/);
  });

  await t.test('admin can delete a user with all their data; actions are logged', async () => {
    const a = await adminClient(srv);
    await kid.put('/api/figures/f1', { name: 'x' });
    assert.equal((await a.del('/api/admin/users/' + uk.id)).status, 200);
    assert.equal((await kid.get('/api/me')).json.user, null);
    assert.equal((await srv.q('SELECT count(*)::int n FROM images WHERE owner = $1', [uk.id])).rows[0].n, 0);
    assert.equal((await srv.q('SELECT count(*)::int n FROM docs WHERE owner = $1', [uk.id])).rows[0].n, 0);
    const log = (await a.get('/api/admin/log')).json.log.map((x) => x.action);
    for (const act of ['login', 'reset_password', 'delete_image', 'create_invite', 'revoke_invite', 'delete_user']) assert.ok(log.includes(act), act);
  });

  await t.test('admin logout', async () => {
    const a = await adminClient(srv);
    assert.equal((await a.post('/api/admin/logout', {})).status, 200);
    assert.equal((await a.get('/api/admin/users')).status, 401);
  });
});

test('admin disabled without ADMIN_PASSWORD', async (t) => {
  const srv = await startServer({ ADMIN_PASSWORD: null });
  t.after(() => srv.stop());
  const r = await srv.client().post('/api/admin/login', { name: 'admin', password: '' });
  assert.equal(r.status, 404); assert.equal(r.json.error, 'admin_disabled');
  assert.equal((await srv.client().get('/api/admin/me')).status, 404);
});

test('static files and headers (as on Vercel)', async (t) => {
  const srv = await startServer();
  t.after(() => srv.stop());

  await t.test('security headers on pages and API, and the bb-server marker in the deployed index.html', async () => {
    const r = await srv.client().get('/');
    assert.equal(r.status, 200);
    const csp = r.headers['content-security-policy'];
    assert.equal(csp, CSP, 'vercel.json CSP == the API CSP');
    assert.match(csp, /frame-ancestors 'none'/); assert.match(csp, /fonts\.googleapis\.com/); assert.match(csp, /img-src 'self' data: blob:/);
    assert.equal(r.headers['x-content-type-options'], 'nosniff');
    assert.equal(r.headers['referrer-policy'], 'no-referrer');
    assert.equal(r.headers['x-frame-options'], 'DENY');
    const html = r.body.toString();
    assert.match(html, /<meta name="claude:search"[^>]*>\n<meta name="bb-server" content="1">/);
    const src = fs.readFileSync(new URL('../../brickbattle/index.html', import.meta.url), 'utf8');
    assert.ok(!src.includes('bb-server'), 'the client source keeps no marker');
    const js = await srv.client().get('/js/store.js');
    assert.equal(js.status, 200); assert.ok(js.headers.etag);
    const again = await srv.client().get('/js/store.js', { headers: { 'If-None-Match': js.headers.etag } });
    assert.equal(again.status, 304);
    const api = await srv.client().get('/api/me');
    assert.equal(api.headers['content-security-policy'], CSP);
    assert.equal(api.headers['cache-control'], 'no-store');
    const adm = await srv.client().get('/admin');
    assert.equal(adm.status, 200); assert.match(adm.body.toString(), /Brick Battle admin/);
  });

  await t.test('no traversal, dotfiles, directory listing or server source', async () => {
    const raw = (p) => new Promise((res) => http.get({ host: '127.0.0.1', port: srv.port, path: p }, (r) => { r.resume(); res(r.statusCode); }));
    for (const p of ['/../package.json', '/%2e%2e/package.json', '/js/../../server-lib/app.js', '/js/', '/lib', '/.env', '/js/%2e%2e%2f%2e%2e%2fpackage.json',
      '/server-lib/app.js', '/db/schema.sql', '/package.json', '/api/index.js', '/dev/server.mjs', '/test/helpers.js', '/vercel.json', '/README.md'])
      assert.equal(await raw(p), 404, p);
  });

  await t.test('api health and me', async () => {
    const h = (await srv.client().get('/api/health')).json;
    assert.equal(h.ok, true); assert.equal(h.db, 'ok'); assert.equal(h.schema, 1);
    assert.equal(h.driver, { 'neon-mock': 'neon', pg: 'pg' }[process.env.BB_TEST_DRIVER] || 'pglite');
    assert.deepEqual((await srv.client().get('/api/me')).json, { user: null, accounts: true, registration: true, uploads: true, online: true });
    assert.equal((await srv.client().get('/api/nothing-here')).status, 404);
  });
});

test('invite rotation: a code removed from INVITE_CODES stops working after a redeploy', async () => {
  const db = await (await import('../server-lib/db.js')).openDb({ dbUrl: 'pglite:memory', dbDriver: '' });
  const run = async (codes, fn) => {
    const srv = await startServer({ INVITE_CODES: codes }, { db, keepDb: true });
    try { await fn(srv.base); } finally { await srv.stop(); }
  };
  await run('old-code', async (base) => {
    assert.equal((await new Client(base).post('/api/register', { name: 'early', password: 'secret1', code: 'old-code' })).status, 201);
  });
  await run('new-code', async (base) => {
    assert.equal((await new Client(base).post('/api/register', { name: 'late1', password: 'secret1', code: 'old-code' })).json.error, 'bad_code');
    assert.equal((await new Client(base).post('/api/register', { name: 'late2', password: 'secret1', code: 'new-code' })).status, 201);
    assert.equal((await new Client(base).post('/api/login', { name: 'early', password: 'secret1' })).status, 200, 'existing accounts keep working');
  });
  await db.close();
});

test('admin password pasted with spaces, a line break or quotes still signs in', async (t) => {
  for (const stored of ['  admin-password-123\n', '"admin-password-123"']) {
    const srv = await startServer({ ADMIN_PASSWORD: stored });
    try {
      assert.equal((await srv.client().post('/api/admin/login', { name: 'boss', password: 'admin-password-123' })).status, 200);
      assert.equal((await srv.client().post('/api/admin/login', { name: 'boss', password: 'admin-password-12' })).status, 401);
      assert.equal((await srv.client().post('/api/admin/login', { name: 'boss', password: '' })).status, 401);
    } finally { await srv.stop(); }
  }
});

