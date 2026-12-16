/* Brick Battle - window.BBNet: direct browser-to-browser links for online play (SPEC_MP part 2).
 *
 * Star topology: every guest connects only to the host. One RTCPeerConnection per guest with two data channels:
 *   ctl  - reliable, ordered: lobby, orders, events, sprites (JSON text)
 *   snap - unreliable, unordered, maxRetransmits 0: state snapshots (binary)
 * Signalling (introductions only) goes through the site's back end:
 *   POST /api/rooms {name, mode} -> {code, peerId, token, ice}
 *   POST /api/rooms/<code>/join {name} -> {peerId, token, hostPeerId, mode, ice}
 *   POST /api/rooms/<code>/signal {token, to, body}
 *   GET  /api/rooms/<code>/signal?token=&since= -> {messages:[{id, from, body}], peers:[{peerId, name}]}
 *   POST /api/rooms/<code>/state {token, state} · POST /api/rooms/<code>/leave {token}
 * Writes carry X-BB: 1 + JSON. Polling (~700 ms) only while a link is being set up; the host keeps a slow 5 s
 * poll while the lobby is open. Nothing about the battle goes through the server.
 * Base URL: window.BB_NET_BASE (default '' = same origin).
 *
 * Debug net conditioner (off by default; tests): BBNet.condition({latency, jitter, loss, stall}) adds delay /
 * jitter / loss to everything THIS page sends. Loss drops snapshots; on the reliable channel a "lost" message is
 * delivered late (as a retransmission would be), never out of order. stall = ms during which nothing gets through
 * (snapshots are dropped, reliable messages wait).
 */
(function () {
  'use strict';
  var POLL_FAST = 700, POLL_BACKOFF = 2000, POLL_SLOW = 5000, POLL_KEEP = 90000, CONNECT_TIMEOUT = 15000, HB_EVERY = 2000, LOST_AFTER = 12000;
  var MAX_CTL = 64 * 1024, MAX_SNAP = 8 * 1024;
  var COND = { latency: 0, jitter: 0, loss: 0, stallUntil: 0 };

  function now() { return (window.performance && performance.now) ? performance.now() : Date.now(); }
  function available() {
    try {
      if (typeof window.RTCPeerConnection !== 'function') return false;
      return !!(window.BB_API && window.BB_API.online === true);
    } catch (e) { return false; }
  }
  function base() { var b = window.BB_NET_BASE; return typeof b === 'string' ? b.replace(/\/$/, '') : ''; }

  /* ---------------- signalling client ---------------- */
  function req(method, path, body, ms, token) {
    return new Promise(function (resolve, reject) {
      var ctl = null;
      try { ctl = new AbortController(); } catch (e) { ctl = null; }
      var t = setTimeout(function () { try { if (ctl) ctl.abort(); } catch (e) { /* ignore */ } var er = new Error('timeout'); er.code = 'timeout'; reject(er); }, ms || 10000);
      var o = { method: method, credentials: 'same-origin', headers: { 'Accept': 'application/json' } };
      if (ms === 'keepalive') { o.keepalive = true; ms = 3000; }
      if (token) o.headers['X-BB-Token'] = token;   // the room token in a header, not in the URL
      if (ctl) o.signal = ctl.signal;
      if (method !== 'GET') { o.headers['Content-Type'] = 'application/json'; o.headers['X-BB'] = '1'; o.body = JSON.stringify(body || {}); }
      fetch(base() + path, o).then(function (r) {
        return r.json().catch(function () { return {}; }).then(function (j) {
          clearTimeout(t);
          if (r.ok) { resolve(j || {}); return; }
          var er = new Error(String((j && j.error) || r.status)); er.code = (j && j.error) || ('http_' + r.status); er.status = r.status; reject(er);
        });
      }, function (e) { clearTimeout(t); var er = new Error('network'); er.code = 'network'; er.cause = e; reject(er); });
    });
  }
  var CODE_RE = /^[ABCDEFGHJKMNPQRSTUVWXYZ]{4}$/;
  var api = {
    create: function (name, mode) { return req('POST', '/api/rooms', { name: name, mode: mode }); },
    join: function (code, name) { return req('POST', '/api/rooms/' + code + '/join', { name: name }); },
    signal: function (code, token, to, body) { return req('POST', '/api/rooms/' + code + '/signal', { token: token, to: to, body: body }); },
    poll: function (code, token, since) { return req('GET', '/api/rooms/' + code + '/signal?since=' + encodeURIComponent(since || 0), null, 10000, token); },
    state: function (code, token, st) { return req('POST', '/api/rooms/' + code + '/state', { token: token, state: st }); },
    leave: function (code, token, keep) { return req('POST', '/api/rooms/' + code + '/leave', { token: token }, keep ? 'keepalive' : 4000); }
  };
  function iceList(ice) {
    if (!Array.isArray(ice)) return [];
    return ice.filter(function (s) { return s && (typeof s.urls === 'string' || Array.isArray(s.urls)); }).slice(0, 8);
  }

  /* ---------------- conditioner ---------------- */
  function condition(o) {
    o = o || {};
    COND.latency = Math.max(0, +o.latency || 0); COND.jitter = Math.max(0, +o.jitter || 0); COND.loss = Math.min(1, Math.max(0, +o.loss || 0));
    if (o.stall) COND.stallUntil = now() + (+o.stall || 0);
    return { latency: COND.latency, jitter: COND.jitter, loss: COND.loss };
  }
  function condOn() { return COND.latency > 0 || COND.jitter > 0 || COND.loss > 0 || COND.stallUntil > now(); }

  /* ---------------- one link (peer connection + ctl + snap) ---------------- */
  function Link(o) {
    var L = this;
    L.peer = o.peer; L.state = 'new'; L.ctl = null; L.snap = null; L.pending = []; L.remoteSet = false;
    L.lastHeard = now(); L.openedAt = 0; L.created = now();
    L.stats = { ctlOut: 0, snapOut: 0, ctlIn: 0, snapIn: 0, ctlMsgsOut: 0, snapMsgsOut: 0, dropped: 0 };
    L.onMessage = o.onMessage || function () {}; L.onOpen = o.onOpen || function () {}; L.onClose = o.onClose || function () {};
    L.sendSignal = o.sendSignal;
    L.ctlQ = []; L.ctlAt = 0;   // conditioner FIFO for the reliable channel
    var pc = L.pc = new RTCPeerConnection({ iceServers: iceList(o.ice) });
    pc.onicecandidate = function (e) { if (e.candidate) L.sendSignal({ t: 'ice', c: e.candidate.toJSON ? e.candidate.toJSON() : { candidate: e.candidate.candidate, sdpMid: e.candidate.sdpMid, sdpMLineIndex: e.candidate.sdpMLineIndex } }); };
    pc.onconnectionstatechange = function () {
      var s = pc.connectionState;
      if (s === 'failed' || s === 'closed') L.close('pc-' + s);
    };
    if (o.offerer) {
      L.wire(pc.createDataChannel('ctl', { ordered: true }));
      L.wire(pc.createDataChannel('snap', { ordered: false, maxRetransmits: 0 }));
      pc.createOffer().then(function (d) { return pc.setLocalDescription(d); }).then(function () {
        L.sendSignal({ t: 'offer', sdp: pc.localDescription.sdp });
      }).catch(function () { L.close('offer'); });
    } else {
      pc.ondatachannel = function (e) { if (e.channel && (e.channel.label === 'ctl' || e.channel.label === 'snap')) L.wire(e.channel); };
    }
  }
  Link.prototype.wire = function (ch) {
    var L = this;
    ch.binaryType = 'arraybuffer';
    L[ch.label] = ch;
    ch.onopen = function () { L.checkOpen(); };
    ch.onclose = function () { if (L.state === 'open') L.close('ch-close'); };
    ch.onmessage = function (e) {
      L.lastHeard = now();
      var d = e.data;
      if (ch.label === 'ctl') {
        if (typeof d !== 'string' || d.length > MAX_CTL) return;   // untrusted: text only, bounded
        L.stats.ctlIn += d.length;
        var m = null;
        try { m = JSON.parse(d); } catch (er) { return; }
        if (!m || typeof m !== 'object' || Array.isArray(m) || typeof m.t !== 'string') return;
        if (m.t === 'hb') return;
        try { L.onMessage('ctl', m, L); } catch (er) { try { console.warn('net ctl', er); } catch (e2) { /* ignore */ } }
      } else {
        if (!(d instanceof ArrayBuffer) || d.byteLength > MAX_SNAP || d.byteLength < 4) return;
        L.stats.snapIn += d.byteLength;
        try { L.onMessage('snap', d, L); } catch (er) { try { console.warn('net snap', er); } catch (e2) { /* ignore */ } }
      }
    };
  };
  Link.prototype.checkOpen = function () {
    if (this.state === 'open' || this.state === 'closed') return;
    if (this.ctl && this.ctl.readyState === 'open' && this.snap && this.snap.readyState === 'open') {
      this.state = 'open'; this.openedAt = now(); this.lastHeard = now();
      this.onOpen(this);
    }
  };
  Link.prototype.signal = function (body) {
    var L = this, pc = L.pc;
    if (!body || typeof body !== 'object' || L.state === 'closed') return;
    if (body.t === 'offer' && typeof body.sdp === 'string' && body.sdp.length < 16000) {
      pc.setRemoteDescription({ type: 'offer', sdp: body.sdp }).then(function () {
        L.remoteSet = true; L.flushIce();
        return pc.createAnswer();
      }).then(function (d) { return pc.setLocalDescription(d); }).then(function () {
        L.sendSignal({ t: 'answer', sdp: pc.localDescription.sdp });
      }).catch(function () { L.close('answer'); });
    } else if (body.t === 'answer' && typeof body.sdp === 'string' && body.sdp.length < 16000) {
      if (L.remoteSet) return;
      pc.setRemoteDescription({ type: 'answer', sdp: body.sdp }).then(function () { L.remoteSet = true; L.flushIce(); }).catch(function () { L.close('answer-set'); });
    } else if (body.t === 'ice' && body.c && typeof body.c.candidate === 'string' && body.c.candidate.length < 1000) {
      if (!L.remoteSet) { if (L.pending.length < 60) L.pending.push(body.c); return; }
      pc.addIceCandidate(body.c).catch(function () { /* a bad candidate is not fatal */ });
    }
  };
  Link.prototype.flushIce = function () { var L = this; L.pending.splice(0).forEach(function (c) { L.pc.addIceCandidate(c).catch(function () { /* ignore */ }); }); };
  /** raw send (after the conditioner) */
  Link.prototype.rawSend = function (ch, data) {
    var c = this[ch];
    if (!c || c.readyState !== 'open') return false;
    try {
      if (ch === 'snap' && c.bufferedAmount > 64 * 1024) { this.stats.dropped++; return false; }   // never queue stale snapshots
      c.send(data);
      return true;
    } catch (e) { return false; }
  };
  Link.prototype.send = function (ch, data) {
    if (this.state !== 'open') return false;
    var size = typeof data === 'string' ? data.length : data.byteLength;
    if (ch === 'ctl') { this.stats.ctlOut += size; this.stats.ctlMsgsOut++; } else { this.stats.snapOut += size; this.stats.snapMsgsOut++; }
    if (!condOn() && !this.ctlQ.length) return this.rawSend(ch, data);
    var L = this, t = now(), stall = COND.stallUntil > t ? COND.stallUntil - t : 0;
    var delay = COND.latency + Math.random() * COND.jitter;
    if (ch === 'snap') {
      if (stall || Math.random() < COND.loss) { this.stats.dropped++; return true; }
      setTimeout(function () { L.rawSend('snap', data); }, delay);
      return true;
    }
    if (Math.random() < COND.loss) delay += 2 * COND.latency + 60;   // a retransmission
    var at = Math.max(t + stall + delay, L.ctlAt);
    L.ctlAt = at;
    L.ctlQ.push({ at: at, d: data });
    if (!L.ctlTimer) L.pumpCtl();
    return true;
  };
  Link.prototype.pumpCtl = function () {
    var L = this;
    L.ctlTimer = 0;
    var t = now();
    while (L.ctlQ.length && L.ctlQ[0].at <= t + 1) L.rawSend('ctl', L.ctlQ.shift().d);
    if (L.ctlQ.length) L.ctlTimer = setTimeout(function () { L.pumpCtl(); }, Math.max(1, L.ctlQ[0].at - t));
  };
  Link.prototype.json = function (m) { try { return this.send('ctl', JSON.stringify(m)); } catch (e) { return false; } };
  Link.prototype.close = function (why) {
    if (this.state === 'closed') return;
    var was = this.state;
    this.state = 'closed'; this.why = why;
    try { if (this.ctl) this.ctl.close(); } catch (e) { /* ignore */ }
    try { if (this.snap) this.snap.close(); } catch (e) { /* ignore */ }
    try { this.pc.close(); } catch (e) { /* ignore */ }
    if (this.ctlTimer) clearTimeout(this.ctlTimer);
    this.onClose(this, why, was);
  };

  /* ---------------- endpoint: host or guest ---------------- */
  var OPEN = [];   // live endpoints: leave the room when the page goes away (tab closed / reloaded) - not mid-battle,
                   // where the seat must stay so he can rejoin with the same code + name
  window.addEventListener('pagehide', function () {
    OPEN.slice().forEach(function (E) { if (!E.closed && E.hideLeave !== false) { E.closed = true; try { api.leave(E.code, E.token, true).catch(function () { /* ignore */ }); } catch (e) { /* ignore */ } } });
  });
  function Endpoint(role, o) {
    var E = this;
    OPEN.push(E);
    E.role = role; E.code = o.code; E.token = o.token; E.me = o.peerId; E.ice = o.ice; E.mode = o.mode;
    E.links = {}; E.since = 0; E.lobbyOpen = role === 'host'; E.closed = false;
    E.handlers = { message: [], open: [], lost: [], fail: [], peers: [] };
    E.pollT = 0; E.hbT = setInterval(function () { E.beat(); }, HB_EVERY / 2);
    E.peers = [];
  }
  Endpoint.prototype.on = function (ev, fn) { (this.handlers[ev] = this.handlers[ev] || []).push(fn); return this; };
  Endpoint.prototype.fire = function (ev) { var a = Array.prototype.slice.call(arguments, 1); (this.handlers[ev] || []).forEach(function (f) { try { f.apply(null, a); } catch (e) { try { console.warn('net handler', ev, e); } catch (er) { /* ignore */ } } }); };
  Endpoint.prototype.makeLink = function (peer, offerer) {
    var E = this;
    var L = new Link({
      peer: peer, offerer: offerer, ice: E.ice,
      sendSignal: function (body) { api.signal(E.code, E.token, peer, body).catch(function () { /* the next poll / retry copes */ }); },
      onMessage: function (ch, m, l) { E.fire('message', l.peer, ch, m, l); },
      onOpen: function (l) { E.fire('open', l.peer, l); E.schedule(); },
      onClose: function (l, why, was) { if (E.links[l.peer] === l) delete E.links[l.peer]; if (!E.closed) E.fire('lost', l.peer, why, was); E.schedule(); }
    });
    E.links[peer] = L;
    E.schedule(0);
    return L;
  };
  Endpoint.prototype.connecting = function () { var E = this; return Object.keys(E.links).some(function (k) { return E.links[k].state !== 'open'; }); };
  /** polling: fast while any link is being set up; slow while the host's lobby admits players; otherwise none */
  Endpoint.prototype.schedule = function (soon) {
    var E = this;
    if (E.closed) return;
    var conn = E.connecting() || (E.role === 'guest' && !Object.keys(E.links).length);
    if (conn && !E.connSince) E.connSince = now(); else if (!conn) E.connSince = 0;
    // fast only while connecting (backing off after a minute of trying); the host's lobby polls slowly; during a
    // battle the host still polls every 90 s so the room (and its code, for rejoins) stays alive on the server
    var want = conn ? (now() - E.connSince > 60000 ? POLL_BACKOFF : POLL_FAST) : (E.role === 'host' ? (E.lobbyOpen ? POLL_SLOW : POLL_KEEP) : 0);
    if (soon === 0 && want) want = 50;
    if (E.pollT) { clearTimeout(E.pollT); E.pollT = 0; }
    if (!want) return;
    E.pollT = setTimeout(function () { E.poll(); }, want);
  };
  Endpoint.prototype.poll = function () {
    var E = this;
    E.pollT = 0;
    if (E.closed) return;
    E.polls = (E.polls || 0) + 1;
    var pr = E.inflight = api.poll(E.code, E.token, E.since);
    pr.catch(function () { /* handled below */ }).then(function () { if (E.inflight === pr) E.inflight = null; });
    pr.then(function (j) {
      if (E.closed) return;
      var msgs = Array.isArray(j.messages) ? j.messages : [];
      if (Array.isArray(j.peers)) { E.peers = j.peers.filter(function (p) { return p && typeof p.peerId === 'string'; }).slice(0, 8); E.fire('peers', E.peers); }
      msgs.forEach(function (m) {
        if (!m || typeof m.from !== 'string' || !m.body || typeof m.body !== 'object') return;
        var id = Number(m.id); if (isFinite(id) && id > E.since) E.since = id;
        E.onSignal(m.from, m.body);
      });
      E.schedule();
    }, function (er) {
      if (er && er.status === 401) { E.fire('fail', 'token'); return; }   // someone took this seat (same nickname) / token gone
      if (er && (er.status === 404 || er.status === 410 || er.status === 403)) { E.fire('fail', 'room'); return; }
      E.schedule();
    });
  };
  Endpoint.prototype.onSignal = function (from, body) {
    var E = this, L = E.links[from];
    if (E.role === 'host') {
      if (body.t === 'offer') {
        if (L) L.close('reoffer');
        if (Object.keys(E.links).length >= 6) return;   // never more links than seats (+ spare for rejoins)
        L = E.makeLink(from, false);
        var LL = L;
        L.connectTimer = setTimeout(function () { if (LL.state !== 'open') LL.close('timeout'); }, CONNECT_TIMEOUT);
        L.signal(body);
        var early = (E.early || {})[from];
        if (early) { delete E.early[from]; early.forEach(function (b) { LL.signal(b); }); }
        return;
      }
      if (L) L.signal(body);
      else if (body.t === 'ice') {   // a candidate that overtook its offer: keep it for a moment
        E.early = E.early || {};
        var q = E.early[from] = E.early[from] || [];
        if (q.length < 40 && Object.keys(E.early).length < 12) q.push(body);
      }
    } else if (from === E.hostPeer && L) L.signal(body);
  };
  Endpoint.prototype.beat = function () {
    var E = this, t = now();
    // This check runs on a timer. If the page itself stood still (tab in the background, phone screen off, a long
    // freeze while a map is built), the timer wakes up BEFORE the messages that arrived meanwhile are handed over:
    // silence measured across such a gap says nothing about the other side. Start counting again from now.
    var stalled = E.lastTick && t - E.lastTick > 3000;
    E.lastTick = t;
    Object.keys(E.links).forEach(function (k) {
      var L = E.links[k];
      if (L.state !== 'open') return;
      if (stalled) L.lastHeard = t;
      if (t - (L.lastBeat || 0) >= HB_EVERY) { L.lastBeat = t; L.json({ t: 'hb' }); }
      if (t - L.lastHeard > LOST_AFTER) L.close('silent');
    });
  };
  Endpoint.prototype.send = function (peer, m) { var L = this.links[peer]; return L ? L.json(m) : false; };
  Endpoint.prototype.sendSnap = function (peer, buf) { var L = this.links[peer]; return L ? L.send('snap', buf) : false; };
  Endpoint.prototype.broadcast = function (m, except) {
    var E = this, s;
    try { s = JSON.stringify(m); } catch (e) { return; }
    Object.keys(E.links).forEach(function (k) { if (k !== except && E.links[k].state === 'open') E.links[k].send('ctl', s); });
  };
  Endpoint.prototype.setState = function (st) { if (this.role === 'host') return api.state(this.code, this.token, st).catch(function () { /* ignore */ }); return Promise.resolve(); };
  Endpoint.prototype.setLobbyOpen = function (on) { this.lobbyOpen = !!on; this.schedule(); };
  Endpoint.prototype.drop = function (peer) { var L = this.links[peer]; if (L) L.close('kick'); };
  Endpoint.prototype.close = function (noLeave) {
    var E = this;
    if (E.closed) return;
    E.closed = true;
    clearInterval(E.hbT); if (E.pollT) clearTimeout(E.pollT);
    var i = OPEN.indexOf(E); if (i >= 0) OPEN.splice(i, 1);
    Object.keys(E.links).forEach(function (k) { E.links[k].close('bye'); });
    // leave after a poll that is still on its way (it would otherwise come back "bad token")
    if (noLeave) return;
    (E.inflight || Promise.resolve()).catch(function () { /* ignore */ }).then(function () { return api.leave(E.code, E.token); }).catch(function () { /* ignore */ });
  };
  Endpoint.prototype.stats = function () {
    var E = this, out = {};
    Object.keys(E.links).forEach(function (k) { out[k] = Object.assign({ state: E.links[k].state }, E.links[k].stats); });
    return out;
  };

  /** host: create a room; resolves with the endpoint (lobby open, polling slowly) */
  function host(name, mode) {
    return api.create(name, mode).then(function (j) {
      if (!j || !CODE_RE.test(String(j.code || '')) || typeof j.peerId !== 'string' || typeof j.token !== 'string') throw Object.assign(new Error('bad'), { code: 'bad' });
      var E = new Endpoint('host', { code: j.code, token: j.token, peerId: j.peerId, ice: j.ice, mode: mode });
      E.schedule();
      return E;
    });
  }
  /** guest: join by code; resolves when both channels to the host are open (or rejects within ~15 s) */
  function join(code, name) {
    code = String(code || '').toUpperCase();
    if (!CODE_RE.test(code)) return Promise.reject(Object.assign(new Error('code'), { code: 'code' }));
    return api.join(code, name).then(function (j) {
      if (!j || typeof j.peerId !== 'string' || typeof j.token !== 'string' || typeof j.hostPeerId !== 'string') throw Object.assign(new Error('bad'), { code: 'bad' });
      var E = new Endpoint('guest', { code: code, token: j.token, peerId: j.peerId, ice: j.ice, mode: j.mode });
      E.hostPeer = j.hostPeerId; E.mode = j.mode;
      return new Promise(function (resolve, reject) {
        var done = false;
        var L = E.makeLink(E.hostPeer, true);
        var to = setTimeout(function () { if (done) return; done = true; E.close(); reject(Object.assign(new Error('connect'), { code: 'connect' })); }, CONNECT_TIMEOUT);
        E.on('open', function () { if (done) return; done = true; clearTimeout(to); resolve(E); });
        E.on('lost', function () { if (done) return; done = true; clearTimeout(to); E.close(); reject(Object.assign(new Error('connect'), { code: 'connect' })); });
        E.on('fail', function (why) { if (done) return; done = true; clearTimeout(to); E.close(); reject(Object.assign(new Error('room'), { code: why === 'token' ? 'name_taken' : 'room' })); });
        void L;
      });
    });
  }

  window.BBNet = {
    available: available, api: api, host: host, join: join, condition: condition, CODE_RE: CODE_RE,
    LOST_AFTER: LOST_AFTER, HB_EVERY: HB_EVERY, CONNECT_TIMEOUT: CONNECT_TIMEOUT, now: now,
    _cond: COND
  };
})();
