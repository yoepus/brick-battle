/* Relay (TURN) credentials: asked for when a key is set, cached, and never a reason for a join to fail. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { iceFor, resetTurnCache } from '../server-lib/rooms.js';

const STUN = [{ urls: 'stun:stun.example:3478' }];
const cfgOn = { ice: STUN, cfTurnKeyId: 'abcdef0123456789', cfTurnToken: 'tok_0123456789abcdef' };

test('no key -> the usual list, nothing fetched', async () => {
  resetTurnCache(); let called = 0;
  const ice = await iceFor({ ice: STUN, cfTurnKeyId: '', cfTurnToken: '' }, async () => { called++; });
  assert.deepEqual(ice, STUN); assert.equal(called, 0);
});
test('key set -> relay first, then the usual list; port 53 dropped; second call uses the cache', async () => {
  resetTurnCache(); const calls = [];
  const f = async (url, o) => { calls.push([url, o]); return { ok: true, json: async () => ({ iceServers: [{ urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.cloudflare.com:53'] }, { urls: ['turn:turn.cloudflare.com:3478?transport=udp', 'turn:turn.cloudflare.com:53?transport=udp', 'turns:turn.cloudflare.com:443?transport=tcp'], username: 'u', credential: 'c' }] }) }; };
  const ice = await iceFor(cfgOn, f);
  assert.equal(calls.length, 1);
  assert.match(calls[0][0], /\/v1\/turn\/keys\/abcdef0123456789\/credentials\/generate-ice-servers$/);
  assert.equal(calls[0][1].headers.Authorization, 'Bearer tok_0123456789abcdef');
  assert.ok(JSON.parse(calls[0][1].body).ttl >= 3600);
  const relay = ice.find((s) => s.username === 'u');
  assert.ok(relay && relay.credential === 'c');
  assert.ok(relay.urls.includes('turns:turn.cloudflare.com:443?transport=tcp'));
  assert.ok(!JSON.stringify(ice).includes(':53'));
  assert.deepEqual(ice[ice.length - 1], STUN[0]);
  await iceFor(cfgOn, f); assert.equal(calls.length, 1);
});
test('Cloudflare down, refusing, or answering nonsense -> the usual list (a join never fails because of the relay)', async () => {
  for (const f of [async () => { throw new Error('net'); }, async () => ({ ok: false, status: 403 }), async () => ({ ok: true, json: async () => ({ iceServers: [{ urls: 'http://evil' }] }) }), async () => ({ ok: true, json: async () => ({}) })]) {
    resetTurnCache();
    assert.deepEqual(await iceFor(cfgOn, f), STUN);
  }
});
