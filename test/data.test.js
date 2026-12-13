/* Ported from the parked server's test/data.test.js. Differences: images live in the images table
 * (not files), and /api/export returns the image bytes separately (images: 'separate'), so the
 * round trip fetches each /api/img/<id> to build the usual export file, exactly as the client does. */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { startServer } from './helpers.js';
import { makePng, chunk, SIG } from '../server-lib/png.js';

const PHOTO_DIR = '/home/claude/uploads_pictures';     // read-only test images (JPEG)
const b64 = (buf) => buf.toString('base64');
function upload(c, png, extra = {}) {
  return c.post('/api/parts', Object.assign({ slot: 'body', name: 'body 1', w: 50, h: 40, png: b64(png) }, extra));
}
function firstJpeg() {
  const f = fs.readdirSync(PHOTO_DIR).find((n) => /\.jpe?g$/i.test(n));
  return fs.readFileSync(path.join(PHOTO_DIR, f));
}

test('saved data API', async (t) => {
  const srv = await startServer();
  t.after(() => srv.stop());
  const A = srv.client(), B = srv.client();
  const ua = await A.register('alice_a'), ub = await B.register('bob_b');

  await t.test('documents round trip (figures, scenes, settings)', async () => {
    const fig = { id: 'ignored', name: 'Rex', team: 'red', slots: { body: { partId: 'b-body-1', dx: 0, dy: 0, scale: 1 } }, createdAt: 1, updatedAt: 2 };
    let r = await A.put('/api/figures/fig-1', fig);
    assert.equal(r.status, 200); assert.equal(r.json.item.id, 'fig-1', 'id comes from the URL, not the body');
    r = await A.get('/api/figures');
    assert.deepEqual(r.json.items.map((x) => x.id), ['fig-1']);
    assert.equal(r.json.items[0].name, 'Rex');
    r = await A.put('/api/scenes/sc-1', { name: 'battle 1', terrain: 'winter', units: [{ uid: 'u1', kind: 'figure', refId: 'fig-1', x: 10, lane: 1, facing: 1 }] });
    assert.equal(r.status, 200);
    r = await A.get('/api/settings');
    assert.equal(r.json.settings, null);
    r = await A.put('/api/settings', { speak: true, readingLevel: 1, progress: { coins: 12, stars: { m1: 3 } } });
    assert.equal(r.status, 200);
    assert.equal((await A.get('/api/settings')).json.settings.progress.coins, 12);
    assert.equal((await B.get('/api/settings')).json.settings, null, 'settings are per account');
  });

  await t.test('unknown kinds, bad ids and bad shapes are refused', async () => {
    assert.equal((await A.put('/api/weapons/w1', { name: 'x' })).status, 404);
    assert.equal((await A.get('/api/weapons')).status, 404);
    assert.equal((await A.put('/api/figures/' + encodeURIComponent('../../etc'), { name: 'x' })).status, 404);
    assert.equal((await A.put('/api/figures/' + 'x'.repeat(65), { name: 'x' })).status, 404);
    assert.equal((await A.put('/api/figures/f9', [1, 2])).status, 400);
    assert.equal((await A.put('/api/figures/f9', { name: 42 })).status, 400);
    assert.equal((await A.put('/api/figures/f9', { slots: 'nope' })).status, 400);
    assert.equal((await A.put('/api/scenes/s9', { units: 'nope' })).status, 400);
    assert.equal((await A.req('PUT', '/api/figures/f9', { raw: '{bad json', headers: { 'Content-Type': 'application/json' } })).status, 400);
    let deep = {}; const root = deep;
    for (let i = 0; i < 40; i++) { deep.a = {}; deep = deep.a; }
    assert.equal((await A.put('/api/figures/f9', root)).status, 400, 'nesting depth limited');
  });

  await t.test('document size limits: 64 KB per document, 256 KB per scene', async () => {
    const big = (n) => ({ name: 'big', pad: 'x'.repeat(n) });
    assert.equal((await A.put('/api/figures/f-big', big(60 * 1024))).status, 200);
    assert.equal((await A.put('/api/figures/f-big', big(66 * 1024))).status, 413);
    assert.equal((await A.put('/api/settings', big(66 * 1024))).status, 413);
    assert.equal((await A.put('/api/scenes/s-big', big(200 * 1024))).status, 200);
    assert.equal((await A.put('/api/scenes/s-big', big(260 * 1024))).status, 413);
    assert.equal((await A.req('PUT', '/api/scenes/s-big', { raw: Buffer.alloc(2 * 1024 * 1024, 32), headers: { 'Content-Type': 'application/json' } })).status, 413);
    await A.del('/api/figures/f-big'); await A.del('/api/scenes/s-big');
  });

  let partA;
  await t.test('good PNG accepted and re-served byte-identical, owner only', async () => {
    const png = makePng(50, 40);
    const r = await upload(A, png);
    assert.equal(r.status, 201, JSON.stringify(r.json));
    partA = r.json.part;
    assert.equal(partA.slot, 'body'); assert.ok(partA.rev);
    const img = await A.get('/api/img/' + partA.id);
    assert.equal(img.status, 200);
    assert.equal(img.headers['content-type'], 'image/png');
    assert.equal(img.headers['x-content-type-options'], 'nosniff');
    assert.match(img.headers['content-security-policy'], /sandbox/);
    assert.ok(img.body.equals(png), 'identical bytes');
    const row = (await srv.q('SELECT bytes, w, h FROM images WHERE owner = $1 AND id = $2', [ua.id, partA.id])).rows[0];
    assert.deepEqual([row.bytes, row.w, row.h], [png.length, 50, 40]);
    const list = await A.get('/api/parts');
    assert.deepEqual(list.json.items.map((p) => p.id), [partA.id]);
  });

  await t.test('two users cannot read, list, overwrite or delete each other\'s data', async () => {
    // read by id
    assert.equal((await B.get('/api/figures/fig-1')).status, 404);
    assert.equal((await B.get('/api/scenes/sc-1')).status, 404);
    assert.equal((await B.get('/api/parts/' + partA.id)).status, 404);
    assert.equal((await B.get('/api/img/' + partA.id)).status, 404);
    assert.equal((await B.get('/api/img/' + ua.id + '/' + partA.id)).status, 404, 'owner-qualified image URL refused too');
    assert.equal((await srv.client().get('/api/img/' + partA.id)).status, 401, 'signed-out refused');
    // list
    assert.deepEqual((await B.get('/api/figures')).json.items, []);
    assert.deepEqual((await B.get('/api/parts')).json.items, []);
    assert.deepEqual((await B.get('/api/scenes')).json.items, []);
    // overwrite: B writing A's id creates B's own document; A's is untouched
    assert.equal((await B.put('/api/figures/fig-1', { name: 'Hacked' })).status, 200);
    assert.equal((await A.get('/api/figures/fig-1')).json.item.name, 'Rex');
    assert.equal((await B.put('/api/parts/' + partA.id, { name: 'Hacked' })).status, 404);
    assert.equal((await A.get('/api/parts/' + partA.id)).json.item.name, 'body 1');
    // upload with A's part id lands in B's own space
    const r = await upload(B, makePng(20, 20, { seed: 9 }), { id: partA.id });
    assert.equal(r.status, 201);
    const aImg = await A.get('/api/img/' + partA.id);
    assert.ok(aImg.body.equals(makePng(50, 40)), 'A image unchanged');
    // delete
    assert.equal((await B.del('/api/figures/fig-1')).status, 200);
    assert.equal((await A.get('/api/figures/fig-1')).status, 200);
    assert.equal((await B.del('/api/parts/' + partA.id)).status, 200);
    assert.equal((await A.get('/api/img/' + partA.id)).status, 200, 'A image survives B deleting "the same" id');
    assert.equal((await B.get('/api/img/' + partA.id)).status, 404);
  });

  await t.test('part metadata update cannot touch server fields', async () => {
    const r = await A.put('/api/parts/' + partA.id, { name: 'my body', slot: 'gear', rev: 'evil', bytes: 1, assetId: 'x' });
    assert.equal(r.status, 200);
    assert.equal(r.json.item.name, 'my body'); assert.equal(r.json.item.slot, 'gear');
    assert.equal(r.json.item.rev, partA.rev); assert.equal(r.json.item.assetId, null);
  });

  await t.test('PNG: tEXt / zTXt / iTXt / eXIf / tIME are stripped, tRNS gAMA sRGB pHYs kept', async () => {
    const keep = [['gAMA', Buffer.from([0, 0, 0xb1, 0x8f])], ['sRGB', Buffer.from([0])], ['pHYs', Buffer.from([0, 0, 0x0b, 0x13, 0, 0, 0x0b, 0x13, 1])]];
    const drop = [['tEXt', Buffer.from('Comment\0secret location 59.8N')], ['eXIf', Buffer.from('MM\0*\0\0\0\x08GPS')],
      ['tIME', Buffer.from([7, 0xea, 12, 13, 10, 0, 0])], ['zTXt', Buffer.concat([Buffer.from('Author\0\0'), zlib.deflateSync('dad')])],
      ['iTXt', Buffer.from('Title\0\0\0\0\0kid photo')]];
    const dirty = makePng(30, 30, { before: keep.concat(drop), after: [['tEXt', Buffer.from('late\0chunk')]] });
    const clean = makePng(30, 30, { before: keep });
    const r = await upload(A, dirty, { name: 'meta' });
    assert.equal(r.status, 201);
    const img = await A.get('/api/img/' + r.json.part.id);
    assert.ok(img.body.equals(clean), 'served file = original minus the stripped chunks');
    for (const t2 of ['tEXt', 'zTXt', 'iTXt', 'eXIf', 'tIME']) assert.ok(!img.body.includes(Buffer.from(t2)), t2 + ' removed');
    assert.ok(!img.body.includes(Buffer.from('secret')));
    const stored = (await srv.q('SELECT png FROM images WHERE owner = $1 AND id = $2', [ua.id, r.json.part.id])).rows[0].png;
    assert.ok(stored.equals(clean), 'stored bytes are the stripped ones');
  });

  await t.test('PNG: JPEG, truncated, oversize, broken and polyglot files are refused', async () => {
    const good = makePng(40, 40);
    const iendAt = good.length - 12;
    const bad = {
      jpeg: firstJpeg().subarray(0, 300 * 1024),
      truncated: good.subarray(0, good.length - 20),
      noIend: good.subarray(0, iendAt),
      dims601: makePng(601, 10),
      dims601h: makePng(10, 601),
      badCrc: (() => { const b = Buffer.from(good); b[40] ^= 0xff; return b; })(),
      htmlAfterIend: Buffer.concat([good, Buffer.from('<html><script>alert(1)</script></html>')]),
      htmlInText: makePng(40, 40, { before: [['tEXt', Buffer.from('x\0<script>alert(1)</script>')]] }),
      htmlInPrivate: makePng(40, 40, { before: [['prVt', Buffer.from('<!DOCTYPE html><body onload=alert(1)>')]] }),
      svgPrefixed: Buffer.concat([Buffer.from('<svg xmlns="http://www.w3.org/2000/svg">'), good]),
      unknownCritical: makePng(40, 40, { before: [['ABCD', Buffer.from('x')]] }),
      gif: Buffer.concat([Buffer.from('GIF89a'), Buffer.alloc(200)]),
      empty: Buffer.alloc(0),
      shortIdat: (() => {    // valid chunks, but the pixel data is too short for 40x40
        const ih = good.subarray(8, 8 + 25);
        return Buffer.concat([SIG, ih, chunk('IDAT', zlib.deflateSync(Buffer.alloc(100))), chunk('IEND', Buffer.alloc(0))]);
      })()
    };
    for (const [name, buf] of Object.entries(bad)) {
      const r = await upload(A, buf, { name });
      assert.ok(r.status === 400 || r.status === 413, name + ' -> ' + r.status + ' ' + JSON.stringify(r.json));
    }
    // a raw (non-JSON) PNG post is refused too
    const r = await A.req('POST', '/api/parts', { raw: good, headers: { 'Content-Type': 'image/png' } });
    assert.equal(r.status, 415);
    assert.equal((await A.get('/api/parts')).json.items.length, 2, 'nothing extra stored');
  });

  await t.test('PNG: oversize bytes refused (MAX_UPLOAD_BYTES)', async () => {
    // 590x590 of noise does not compress: about 1.4 MB > 400 KB
    const big = makePng(590, 590, { seed: 3 });
    const noise = (() => {
      const w = 590, h = 590, raw = crypto.randomBytes(h * (1 + w * 4));
      for (let y = 0; y < h; y++) raw[y * (1 + w * 4)] = 0;
      const ih = big.subarray(8, 8 + 25);
      return Buffer.concat([SIG, ih, chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
    })();
    assert.ok(noise.length > 400 * 1024);
    const r = await upload(A, noise);
    assert.equal(r.status, 413);
  });

  await t.test('upload limit: MAX_PARTS_PER_USER', async () => {
    const s2 = await startServer({ MAX_PARTS_PER_USER: '3' });
    try {
      const c = s2.client(); await c.register('few_parts');
      for (let i = 0; i < 3; i++) assert.equal((await upload(c, makePng(10, 10, { seed: i }))).status, 201);
      const r = await upload(c, makePng(10, 10));
      assert.equal(r.status, 409); assert.equal(r.json.error, 'too_many');
    } finally { await s2.stop(); }
  });

  await t.test('uploads are rate limited: 60 per hour per user', async () => {
    const c = srv.client(); await c.register('uploader');
    const png = makePng(8, 8);
    for (let i = 0; i < 60; i++) {
      const r = await upload(c, png, { name: 'p' + i });
      assert.equal(r.status, 201);
    }
    const r = await upload(c, png);
    assert.equal(r.status, 429);
  });

  await t.test('export -> import round trip into a second account', async () => {
    const exp = await A.get('/api/export');
    assert.equal(exp.status, 200);
    assert.match(exp.headers['content-disposition'], /attachment/);
    const data = JSON.parse(exp.body.toString());
    assert.equal(data.format, 'brickbattle-export');
    assert.equal(data.images, 'separate');
    for (const p of data.parts) {
      assert.equal(p.png, undefined, 'no inline image bytes');
      const img = await A.get('/api/img/' + p.id);
      assert.equal(img.status, 200);
      p.png = img.body.toString('base64');
    }
    delete data.images;
    assert.equal(data.parts.length, 2); assert.ok(data.figures.length >= 1); assert.equal(data.scenes.length, 1);
    const C = srv.client(); await C.register('carol_c');
    const r = await C.post('/api/import', data);
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.deepEqual([r.json.parts, r.json.scenes, r.json.settings, r.json.skipped], [2, 1, true, 0]);
    const ids = (x) => x.json.items.map((i) => i.id).sort();
    assert.deepEqual(ids(await C.get('/api/parts')), ids(await A.get('/api/parts')));
    assert.deepEqual(ids(await C.get('/api/figures')), ids(await A.get('/api/figures')));
    assert.deepEqual((await C.get('/api/figures/fig-1')).json.item, (await A.get('/api/figures/fig-1')).json.item);
    for (const p of data.parts) {
      const a = await A.get('/api/img/' + p.id), c = await C.get('/api/img/' + p.id);
      assert.ok(a.body.equals(c.body), 'image bytes equal');
    }
    assert.equal((await C.get('/api/settings')).json.settings.progress.coins, 12);
    // import validates images like an upload
    const evil = JSON.parse(JSON.stringify(data));
    evil.parts[0].png = b64(Buffer.concat([makePng(5, 5), Buffer.from('<html>')]));
    evil.parts[0].id = 'evil-1';
    const D = srv.client(); await D.register('dave_d');
    const r2 = await D.post('/api/import', evil);
    assert.equal(r2.json.parts, 1); assert.equal(r2.json.skipped, 1);
    assert.equal((await D.post('/api/import', { format: 'nope' })).status, 400);
  });

  await t.test('account deletion removes rows and files', async () => {
    const E = srv.client(); const ue = await E.register('eve_e', 'eve-pass');
    const r = await upload(E, makePng(9, 9));
    await E.put('/api/figures/f1', { name: 'x' });
    await E.put('/api/settings', { speak: false });
    assert.equal((await srv.q('SELECT count(*)::int n FROM images WHERE owner = $1', [ue.id])).rows[0].n, 1);
    assert.equal((await E.del('/api/me', { password: 'wrong', confirm: 'delete' })).status, 401);
    assert.equal((await E.del('/api/me', { password: 'eve-pass' })).status, 400, 'needs the confirm word');
    const d = await E.del('/api/me', { password: 'eve-pass', confirm: 'delete' });
    assert.equal(d.status, 200);
    const n = async (sql) => (await srv.q(sql, [ue.id])).rows[0].n;
    assert.equal(await n('SELECT count(*)::int n FROM images WHERE owner = $1'), 0, 'images gone');
    assert.equal(await n('SELECT count(*)::int n FROM docs WHERE owner = $1'), 0);
    assert.equal(await n('SELECT count(*)::int n FROM sessions WHERE user_id = $1'), 0);
    assert.equal(await n('SELECT count(*)::int n FROM users WHERE id = $1'), 0);
    assert.equal((await E.get('/api/me')).json.user, null);
    assert.equal((await srv.client().post('/api/login', { name: 'eve_e', password: 'eve-pass' })).status, 401);
  });
});

test('uploads disabled by env', async (t) => {
  const srv = await startServer({ ALLOW_UPLOADS: 'false' });
  t.after(() => srv.stop());
  const c = srv.client(); await c.register('no_upload');
  assert.equal((await c.get('/api/me')).json.uploads, false);
  const r = await upload(c, makePng(10, 10));
  assert.equal(r.status, 403); assert.equal(r.json.error, 'uploads_off');
  assert.equal((await c.put('/api/figures/f1', { name: 'still fine' })).status, 200);
  const imp = await c.post('/api/import', { format: 'brickbattle-export', version: 1, parts: [{ id: 'p1', slot: 'body', name: 'x', w: 10, h: 10, png: b64(makePng(10, 10)) }], figures: [], scenes: [] });
  assert.equal(imp.json.parts, 0); assert.equal(imp.json.skipped, 1);
});
