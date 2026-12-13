/* Signalling for direct browser connections (contract shared with SPEC_MP.md). */
import test from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from './helpers.js';

const CODE_RE = /^[ABCDEFGHJKMNPQRSTUVWXYZ]{4}$/;
const poll = (c, code, token, since = 0) => c.get('/api/rooms/' + code + '/signal?token=' + encodeURIComponent(token) + '&since=' + since);

test('online rooms', async (t) => {
  const srv = await startServer();
  t.after(() => srv.stop());

  await t.test('create: code, peer, token, ice; guest and signed-in names', async () => {
    const g = srv.client();
    const r = await g.post('/api/rooms', { name: 'Zeddy', mode: '1v1' });
    assert.equal(r.status, 201, JSON.stringify(r.json));
    assert.match(r.json.code, CODE_RE);
    assert.match(r.json.peerId, /^p[A-Za-z0-9_-]{8,16}$/);
    assert.match(r.json.token, /^[A-Za-z0-9_-]{43}$/);
    assert.deepEqual(r.json.ice, [{ urls: 'stun:stun.l.google.com:19302' }, { urls: 'stun:stun.cloudflare.com:3478' }]);
    assert.equal(r.json.name, 'Zeddy');
    const rows = (await srv.q('SELECT token_hash FROM room_peers WHERE code = $1', [r.json.code])).rows;
    assert.ok(rows.length === 1 && rows[0].token_hash !== r.json.token && /^[0-9a-f]{64}$/.test(rows[0].token_hash), 'only the hash is stored');
    // signed in: the account name wins over the body
    const s = srv.client(); await s.register('max_99');
    const r2 = await s.post('/api/rooms', { name: 'Whatever', mode: '2v2' });
    assert.equal(r2.status, 201); assert.equal(r2.json.name, 'max_99');
    // bad names / modes
    for (const [body, err] of [[{ name: 'ab', mode: '1v1' }, 'bad_name'], [{ name: 'has space', mode: '1v1' }, 'bad_name'],
      [{ name: 'thirteenchars', mode: '1v1' }, 'bad_name'], [{ name: 'admin', mode: '1v1' }, 'bad_name'], [{ name: 'Poop', mode: '1v1' }, 'rude_name'],
      [{ name: 'Okay', mode: '3v3' }, 'bad_mode'], [{ name: 'Okay' }, 'bad_mode']]) {
      const x = await srv.client().post('/api/rooms', body);
      assert.equal(x.json.error, err, JSON.stringify(body));
    }
    // writes need the CSRF header
    assert.equal((await srv.client().post('/api/rooms', { name: 'Okay', mode: '1v1' }, { csrf: false })).status, 403);
    assert.equal((await srv.client().post('/api/rooms', { name: 'Okay', mode: '1v1' }, { headers: { Origin: 'https://evil.example' } })).status, 403);
  });

  await t.test('full flow: join, signal both ways, since-cursor, peers, lock, full, leave', async () => {
    const H = srv.client(), G = srv.client(), X = srv.client();
    const host = (await H.post('/api/rooms', { name: 'Hosty', mode: '1v1' })).json;
    const code = host.code;
    let r = await G.post('/api/rooms/' + code + '/join', { name: 'Guesty' });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    const guest = r.json;
    assert.equal(guest.hostPeerId, host.peerId); assert.equal(guest.mode, '1v1'); assert.ok(Array.isArray(guest.ice));
    assert.equal(guest.rejoin, false);
    // lowercase code works too
    r = await X.post('/api/rooms/' + code.toLowerCase() + '/join', { name: 'Third' });
    assert.equal(r.status, 409); assert.equal(r.json.error, 'full', '1v1 holds two');

    // guest -> host offer
    const offer = { type: 'offer', sdp: 'v=0\r\n' + 'a=x\r\n'.repeat(50) };
    r = await G.post('/api/rooms/' + code + '/signal', { token: guest.token, to: host.peerId, body: offer });
    assert.equal(r.status, 200); assert.equal(r.json.ok, true);
    r = await poll(H, code, host.token);
    assert.equal(r.status, 200);
    assert.equal(r.json.messages.length, 1);
    assert.deepEqual(r.json.messages[0].body, offer);
    assert.equal(r.json.messages[0].from, guest.peerId);
    assert.deepEqual(r.json.peers.map((p) => [p.peerId, p.name, p.guest]), [[host.peerId, 'Hosty', true], [guest.peerId, 'Guesty', true]]);
    const firstId = r.json.messages[0].id;
    // host -> guest answer + candidates
    for (const body of [{ type: 'answer', sdp: 'v=0' }, { candidate: 'candidate:1 1 udp 1 10.0.0.1 5000 typ host', sdpMid: '0' }, { candidate: 'c2' }]) {
      assert.equal((await H.post('/api/rooms/' + code + '/signal', { token: host.token, to: guest.peerId, body })).status, 200);
    }
    r = await poll(G, code, guest.token);
    assert.equal(r.json.messages.length, 3);
    assert.equal(r.json.messages[0].body.type, 'answer');
    const ids = r.json.messages.map((m) => m.id);
    assert.ok(ids[0] < ids[1] && ids[1] < ids[2], 'oldest first');
    // since-cursor: only newer messages; acknowledged ones are deleted
    r = await poll(G, code, guest.token, ids[1]);
    assert.deepEqual(r.json.messages.map((m) => m.id), [ids[2]]);
    r = await poll(G, code, guest.token, ids[2]);
    assert.deepEqual(r.json.messages, []);
    assert.equal((await srv.q('SELECT count(*)::int n FROM signals WHERE to_peer = $1', [guest.peerId])).rows[0].n, 0, 'delivered + acknowledged -> deleted');
    // the host still sees its own (not yet acknowledged) message until it moves the cursor
    assert.equal((await poll(H, code, host.token, 0)).json.messages.length, 1);
    assert.equal((await poll(H, code, host.token, firstId)).json.messages.length, 0);

    // bad token / wrong room / foreign peer
    assert.equal((await poll(G, code, 'x'.repeat(43))).status, 401);
    assert.equal((await poll(G, code, 'short')).status, 401);
    const other = (await srv.client().post('/api/rooms', { name: 'Other', mode: '1v1' })).json;
    assert.equal((await poll(G, other.code, guest.token)).status, 401, 'token is scoped to its room');
    r = await G.post('/api/rooms/' + code + '/signal', { token: guest.token, to: other.peerId, body: {} });
    assert.equal(r.status, 404, 'cannot message a peer of another room');
    r = await G.post('/api/rooms/' + code + '/signal', { token: guest.token, to: guest.peerId, body: {} });
    assert.equal(r.status, 400, 'not to yourself');
    r = await G.post('/api/rooms/' + code + '/signal', { token: guest.token, to: host.peerId, body: { sdp: 'x'.repeat(17 * 1024) } });
    assert.equal(r.status, 413, 'body <= 16 KB');
    // token in a header instead of the URL
    r = await G.get('/api/rooms/' + code + '/signal?since=0', { headers: { 'X-BB-Token': guest.token } });
    assert.equal(r.status, 200);

    // state: host only; "playing" locks the room
    r = await G.post('/api/rooms/' + code + '/state', { token: guest.token, state: 'playing' });
    assert.equal(r.status, 403); assert.equal(r.json.error, 'not_host');
    r = await H.post('/api/rooms/' + code + '/state', { token: host.token, state: 'nonsense' });
    assert.equal(r.status, 400);
    r = await H.post('/api/rooms/' + code + '/state', { token: host.token, state: 'playing' });
    assert.equal(r.status, 200);
    assert.equal((await poll(G, code, guest.token)).json.state, 'playing');

    // the guest drops out; a NEW player cannot join a battle in progress...
    r = await G.post('/api/rooms/' + code + '/leave', { token: guest.token });
    assert.equal(r.status, 200);
    assert.equal((await poll(G, code, guest.token)).status, 401, 'old token dead after leave');
    r = await X.post('/api/rooms/' + code + '/join', { name: 'Newbie' });
    assert.equal(r.status, 409); assert.equal(r.json.error, 'locked');
    // ...back to lobby, then the host leaves = room closed
    await H.post('/api/rooms/' + code + '/state', { token: host.token, state: 'lobby' });
    r = await X.post('/api/rooms/' + code + '/join', { name: 'Newbie' });
    assert.equal(r.status, 200);
    assert.equal((await H.post('/api/rooms/' + code + '/leave', { token: host.token })).status, 200);
    r = await srv.client().post('/api/rooms/' + code + '/join', { name: 'Late' });
    assert.equal(r.status, 404); assert.equal(r.json.error, 'gone');
    assert.equal((await srv.q('SELECT count(*)::int n FROM room_peers WHERE code = $1', [code])).rows[0].n, 0);
  });

  await t.test('rejoin a running battle with the same name (SPEC_MP dropouts); host name and accounts protected', async () => {
    const H = srv.client(), G = srv.client();
    const host = (await H.post('/api/rooms', { name: 'Hosta', mode: '1v1v1' })).json;
    const g1 = (await G.post('/api/rooms/' + host.code + '/join', { name: 'Kid' })).json;
    const sKid = srv.client(); await sKid.register('signed_kid');
    const s1 = (await sKid.post('/api/rooms/' + host.code + '/join', { name: 'ignored' })).json;
    assert.equal(s1.name, 'signed_kid');
    assert.equal((await srv.client().post('/api/rooms/' + host.code + '/join', { name: 'Four' })).json.error, 'full', '1v1v1 holds three');
    await H.post('/api/rooms/' + host.code + '/state', { token: host.token, state: 'playing' });
    // same guest name -> seat replaced, old token dead
    const again = await srv.client().post('/api/rooms/' + host.code + '/join', { name: 'kid' });
    assert.equal(again.status, 200, JSON.stringify(again.json));
    assert.equal(again.json.rejoin, true);
    assert.equal((await poll(G, host.code, g1.token)).status, 401);
    assert.equal((await srv.q('SELECT count(*)::int n FROM room_peers WHERE code = $1', [host.code])).rows[0].n, 3);
    // a guest cannot take the signed-in player's seat, nor the host's
    let r = await srv.client().post('/api/rooms/' + host.code + '/join', { name: 'Hosta' });
    assert.equal(r.json.error, 'name_taken');
    const sneaky = srv.client(); await sneaky.register('other_kid');
    r = await sneaky.post('/api/rooms/' + host.code + '/join', {});
    assert.equal(r.json.error, 'locked');
    // the signed-in kid himself can rejoin from another device
    const sKid2 = srv.client(); await sKid2.post('/api/login', { name: 'signed_kid', password: 'secret1' });
    r = await sKid2.post('/api/rooms/' + host.code + '/join', {});
    assert.equal(r.status, 200); assert.equal(r.json.rejoin, true);
    assert.equal((await poll(sKid, host.code, s1.token)).status, 401);
    // peers list marks signed-in players
    const peers = (await poll(H, host.code, host.token)).json.peers;
    assert.deepEqual(peers.map((p) => [p.name, p.guest, p.host]).sort(), [['Hosta', true, true], ['kid', true, false], ['signed_kid', false, false]].sort());
  });

  await t.test('parallel joins cannot overfill a room', async () => {
    const H = srv.client();
    const host = (await H.post('/api/rooms', { name: 'Busy', mode: '2v2' })).json;
    const res = await Promise.all(['Aaa', 'Bbb', 'Ccc', 'Ddd', 'Eee', 'Fff'].map((n) => srv.client().post('/api/rooms/' + host.code + '/join', { name: n })));
    assert.equal(res.filter((r) => r.status === 200).length, 3);
    assert.ok(res.filter((r) => r.status !== 200).every((r) => r.json.error === 'full'));
  });

  await t.test('expiry: messages after 2 minutes, rooms after 15 minutes without requests', async () => {
    const H = srv.client(), G = srv.client();
    const host = (await H.post('/api/rooms', { name: 'Old', mode: '1v1' })).json;
    const g = (await G.post('/api/rooms/' + host.code + '/join', { name: 'Older' })).json;
    await G.post('/api/rooms/' + host.code + '/signal', { token: g.token, to: host.peerId, body: { n: 1 } });
    await srv.q('UPDATE signals SET created_at = created_at - 121000 WHERE code = $1', [host.code]);
    assert.deepEqual((await poll(H, host.code, host.token)).json.messages, [], 'old message not delivered');
    await srv.ctx.sweep();
    assert.equal((await srv.q('SELECT count(*)::int n FROM signals WHERE code = $1', [host.code])).rows[0].n, 0, 'and swept');
    await srv.q('UPDATE rooms SET last_seen = last_seen - 16 * 60000 WHERE code = $1', [host.code]);
    assert.equal((await poll(H, host.code, host.token)).status, 404, 'stale room is gone');
    assert.equal((await srv.client().post('/api/rooms/' + host.code + '/join', { name: 'Late' })).json.error, 'gone');
    await srv.ctx.sweep();
    assert.equal((await srv.q('SELECT count(*)::int n FROM rooms WHERE code = $1', [host.code])).rows[0].n, 0);
    assert.equal((await srv.q('SELECT count(*)::int n FROM room_peers WHERE code = $1', [host.code])).rows[0].n, 0);
  });

  await t.test('closing via state "closed"', async () => {
    const H = srv.client();
    const host = (await H.post('/api/rooms', { name: 'Shut', mode: '1v1' })).json;
    assert.equal((await H.post('/api/rooms/' + host.code + '/state', { token: host.token, state: 'closed' })).status, 200);
    assert.equal((await srv.client().post('/api/rooms/' + host.code + '/join', { name: 'Nope' })).json.error, 'gone');
  });

  await t.test('signalling limit: 600 / 10 min / peer; join limit per IP stops code guessing', async () => {
    const H = srv.client();
    const host = (await H.post('/api/rooms', { name: 'Spammy', mode: '1v1' })).json;
    await srv.q("INSERT INTO rate (key, count, prev_count, window_start, expires_at) VALUES ($1, 600, 0, $2, $3)", ['sig:' + host.peerId, Date.now(), Date.now() + 1e9]);
    const r = await poll(H, host.code, host.token);
    assert.equal(r.status, 429); assert.ok(Number(r.headers['retry-after']) > 0);
    const guesser = srv.client();
    let last;
    for (let i = 0; i < 31; i++) last = await guesser.post('/api/rooms/ZZZZ/join', { name: 'Guess' });
    assert.equal(last.status, 429);
  });

  await t.test('admin sees and can close open rooms', async () => {
    const a = srv.client();
    assert.equal((await a.post('/api/admin/login', { name: 'boss', password: 'admin-password-123' })).status, 200);
    const host = (await srv.client().post('/api/rooms', { name: 'Seen', mode: '1v1' })).json;
    const list = (await a.get('/api/admin/rooms')).json.rooms;
    const mine = list.find((x) => x.code === host.code);
    assert.ok(mine); assert.equal(mine.host, 'Seen'); assert.deepEqual(mine.peers, [{ name: 'Seen', guest: true }]);
    assert.equal((await a.del('/api/admin/rooms/' + host.code)).status, 200);
    assert.equal((await srv.client().post('/api/rooms/' + host.code + '/join', { name: 'Nope' })).json.error, 'gone');
  });
});
