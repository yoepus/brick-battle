/* Import of a file made from another device: people, battles and progress arrive; progress is
 * taken when the file has more stars than the account, never when it has fewer. */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { startServer } from './helpers.js';

const FILE = process.env.BB_TRANSFER_FILE;
const sample = FILE ? JSON.parse(fs.readFileSync(FILE, 'utf8')) : {
  format: 'brickbattle-export', version: 1, parts: [], scenes: [],
  figures: [{ id: 'f1', name: 'a', team: 'blue', slots: { body: { partId: 'lib-1', dx: 0, dy: 0, rot: 0, scale: 1, flip: false }, head: null, hat: null, gear: null, itemL: null, itemR: null }, createdAt: 1, updatedAt: 1 }],
  settings: { sound: true, progress: { stars: 16, coins: 221, done: { m1: 3 } } }
};

test('import moves people, battles and progress into an account that already has fresh settings', async (t) => {
  const srv = await startServer();
  t.after(() => srv.stop());
  const c = srv.client();
  assert.equal((await c.post('/api/register', { name: 'zed', password: 'secret1', code: 'good-code' })).status, 201);
  // the game saves default settings on first run
  assert.equal((await c.req('PUT', '/api/settings', { json: { sound: true, zoom: 0 } })).status, 200);
  const r = await c.post('/api/import', sample);
  assert.equal(r.status, 200);
  assert.equal(r.json.skipped, 0);
  assert.equal(r.json.figures, sample.figures.length);
  assert.equal(r.json.scenes, sample.scenes.length);
  assert.equal(r.json.settings, true);
  const got = (await c.get('/api/settings')).json.settings;
  assert.equal(got.progress.stars, sample.settings.progress.stars);
  assert.equal(got.progress.coins, sample.settings.progress.coins);
  const figs = (await c.get('/api/figures')).json;
  assert.equal((figs.figures || figs.items || figs).length, sample.figures.length);
  // fewer stars in the file: the account keeps its own progress
  const less = JSON.parse(JSON.stringify(sample)); less.settings.progress.stars = 1; less.settings.progress.coins = 5;
  const r2 = await c.post('/api/import', less);
  assert.equal(r2.json.settings, false);
  assert.equal((await c.get('/api/settings')).json.settings.progress.coins, sample.settings.progress.coins);
});
