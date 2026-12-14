/* Brick Battle - window.BBOnline: the online session (SPEC_MP parts 3-4) on top of window.BBNet.
 * Lobby (seats, settings, armies + sprites, ready), deploy placements, and the battle protocol plumbing
 * (orders, events, snapshots, pause, dropouts, emotes). The battle itself (host simulation, guest rendering)
 * lives in js/app.js, which calls into this module. Everything a peer sends is untrusted: every message is
 * validated here (types, sizes, ranges, known weapon kinds, PNG signature) before the app sees it.
 *
 * ctl messages (JSON, field t = type):
 *  guest -> host: hello{name} seat{team} ready{on} army{figs:[{name,w:[k,k]}],vehs:[{b}|{n}]} spr{k,i,n,of,d}
 *                 place{list:[[k,i,x,y]]} o{seq,type,units,x,y,target,prop,dx,dy} pause{on} emote{k,u} resync{} bye{}
 *  host -> guest: welcome{you,mode,phase} lobby{phase,settings,players} army{from,figs,vehs} spr{from,k,i,n,of,d}
 *                 deploy{seed,settings,owners,allies} start{units,human,obj} count{n} go{} ev{l:[...]} units{add,del}
 *                 pause{on,by} zzz{id,on,ai} emote{id,k,u} win{team,obj} lobbyBack{} full{} no{why}
 *                 armyNo{why:'coins'} (GM: his army was refused - over the coin budget / caps; he picks again)
 *                 obj{s} (GM: flags / middle state, when it changes and once a second; see objState in app.js)
 * GM: settings = {terrain, map, fog, gm: battle|flags|middle, clock: minutes, budget: small|medium|large}; armies are
 * bought with a coin budget (prices from js/missions.js), capped at 16 people + 5 vehicles; players[].c = coins spent.
 * snap (binary, host -> guest): see encodeSnap below.
 */
(function () {
  'use strict';
  var NET = function () { return window.BBNet || null; };
  var FORMATS = {
    '1v1': { seats: ['blue', 'red'] },
    '2v2': { seats: ['blue', 'blue', 'red', 'red'] },
    '1v1v1': { seats: ['blue', 'red', 'green'] }
  };
  // start zones as fractions of the map (x, y, w, h) per seat
  var ZONES = {
    '1v1': [[0.03, 0.12, 0.2, 0.76], [0.77, 0.12, 0.2, 0.76]],
    '2v2': [[0.03, 0.06, 0.2, 0.42], [0.03, 0.52, 0.2, 0.42], [0.77, 0.06, 0.2, 0.42], [0.77, 0.52, 0.2, 0.42]],
    '1v1v1': [[0.03, 0.06, 0.22, 0.44], [0.75, 0.06, 0.22, 0.44], [0.37, 0.6, 0.26, 0.34]]
  };
  var MAPS = { small: { w: 2400, h: 1600 }, big: { w: 5200, h: 3500 } };
  // GM part B: armies are bought with a coin budget (the same for every player) at the mission shop's prices
  var BUDGETS = { small: 40, medium: 70, large: 110 };
  var CAPS = { p: 16, v: 5 };              // safety caps per player, whatever the budget
  var ARMY_ALIAS = { small: 'small', mid: 'medium', big: 'large' };   // (older callers: army sizes -> budgets)
  var GAME_MODES = ['battle', 'flags', 'middle'];
  var CLOCKS = { flags: [5, 8, 12], middle: [3, 5, 8] }, CLOCK_DEF = { flags: 8, middle: 5 };
  /** the preset a clock length brings: budget + map size (the host can change each afterwards) */
  function clockPreset(min) { return min >= 12 ? { budget: 'large', map: 'big' } : min >= 8 ? { budget: 'medium', map: 'small' } : { budget: 'small', map: 'small' }; }
  function budgetMap(b) { return b === 'large' ? 'big' : 'small'; }
  function clockOK(gm, min) { return !!CLOCKS[gm] && CLOCKS[gm].indexOf(min) >= 0; }
  var TERRAINS = ['winter', 'desert', 'forest'];
  var WEAPON_KINDS = ['fists', 'knife', 'pistol', 'smg', 'rifle', 'mg', 'sniper', 'bazooka', 'tool'];
  var ORDER_TYPES = { move: 1, attack: 1, enter: 1, exit: 1, fire: 1, stopFire: 1, hop: 1, flip: 1, attackProp: 1, drive: 1 };
  var NAME_RE = /^[A-Za-z0-9]{3,12}$/;
  var CHUNK = 11000;                 // base64 chars per sprite chunk (message stays under 12 KB)
  var PLAYER_CAP = 1536 * 1024;      // decoded sprite bytes per player
  var SPRITE_CAP = 400 * 1024;       // one sprite
  var FIG_MAX = { w: 256, h: 256 }, VEH_MAX = { w: 400, h: 300 };
  var GRACE = 60;                    // s: a dropped player's units wait (zzz) this long, then the computer runs them

  function now() { return NET() ? NET().now() : Date.now(); }
  function isNum(v, lo, hi) { return typeof v === 'number' && isFinite(v) && v >= lo && v <= hi; }
  function isInt(v, lo, hi) { return isNum(v, lo, hi) && Math.floor(v) === v; }
  function str(v, max) { return typeof v === 'string' && v.length <= max; }
  function cleanName(v) { return typeof v === 'string' && NAME_RE.test(v) ? v : null; }
  function zoneOf(mode, seat, map) {
    var z = (ZONES[mode] || ZONES['1v1'])[seat] || ZONES['1v1'][0], M = MAPS[map] || MAPS.small;
    return { x: Math.round(z[0] * M.w), y: Math.round(z[1] * M.h), w: Math.round(z[2] * M.w), h: Math.round(z[3] * M.h) };
  }
  function seatsOf(mode) { return (FORMATS[mode] || FORMATS['1v1']).seats; }

  /* ---------------- PNG checks + base64 ---------------- */
  var PNG_SIG = [137, 80, 78, 71, 13, 10, 26, 10];
  function b64ToBytes(s) {
    if (typeof s !== 'string' || !/^[A-Za-z0-9+/]*={0,2}$/.test(s)) return null;
    try { var bin = atob(s), b = new Uint8Array(bin.length); for (var i = 0; i < bin.length; i++) b[i] = bin.charCodeAt(i); return b; } catch (e) { return null; }
  }
  function bytesToB64(b) { var s = '', CH = 0x8000; for (var i = 0; i < b.length; i += CH) s += String.fromCharCode.apply(null, b.subarray(i, i + CH)); return btoa(s); }
  /** {w, h} of a PNG, or null when it is not a plain PNG within the limits */
  function pngInfo(b, max) {
    if (!b || b.length < 33 || b.length > SPRITE_CAP) return null;
    for (var i = 0; i < 8; i++) if (b[i] !== PNG_SIG[i]) return null;
    if (b[12] !== 73 || b[13] !== 72 || b[14] !== 68 || b[15] !== 82) return null;   // IHDR first
    var w = ((b[16] << 24) | (b[17] << 16) | (b[18] << 8) | b[19]) >>> 0, h = ((b[20] << 24) | (b[21] << 16) | (b[22] << 8) | b[23]) >>> 0;
    if (!w || !h || w > max.w || h > max.h) return null;
    return { w: w, h: h };
  }
  function canvasToPng(c) {
    return new Promise(function (res) {
      try { c.toBlob(function (bl) { if (!bl) { res(null); return; } bl.arrayBuffer().then(function (ab) { res(new Uint8Array(ab)); }, function () { res(null); }); }, 'image/png'); }
      catch (e) { res(null); }
    });
  }
  /** PNG bytes -> canvas (in memory only; never saved) */
  function pngToCanvas(bytes) {
    var blob = new Blob([bytes], { type: 'image/png' });
    var done = function (im) { var c = document.createElement('canvas'); c.width = im.width; c.height = im.height; c.getContext('2d').drawImage(im, 0, 0); return c; };
    if (window.createImageBitmap) return createImageBitmap(blob).then(function (bm) { var c = done(bm); try { bm.close(); } catch (e) { /* ignore */ } return c; });
    return new Promise(function (res, rej) {
      var url = URL.createObjectURL(blob), im = new Image();
      im.onload = function () { URL.revokeObjectURL(url); res(done(im)); };
      im.onerror = function () { URL.revokeObjectURL(url); rej(new Error('png')); };
      im.src = url;
    });
  }

  /* ---------------- army validation ---------------- */
  function validArmy(m, lim, builtinIds) {
    if (!m || !Array.isArray(m.figs) || !Array.isArray(m.vehs)) return null;
    if (m.figs.length < 1 || m.figs.length > Math.min(lim.p, CAPS.p) || m.vehs.length > Math.min(lim.v, CAPS.v)) return null;
    var figs = [], vehs = [];
    for (var i = 0; i < m.figs.length; i++) {
      var f = m.figs[i];
      if (!f || typeof f !== 'object') return null;
      var name = typeof f.name === 'string' ? f.name.replace(/[^\w ]/g, '').slice(0, 20) : '';
      if (!Array.isArray(f.w) || f.w.length > 2) return null;
      for (var k = 0; k < f.w.length; k++) if (WEAPON_KINDS.indexOf(f.w[k]) < 0) return null;
      figs.push({ name: name, w: f.w.slice() });
    }
    for (i = 0; i < m.vehs.length; i++) {
      var v = m.vehs[i];
      if (!v || typeof v !== 'object') return null;
      if (typeof v.b === 'string') { if (builtinIds.indexOf(v.b) < 0) return null; vehs.push({ b: v.b }); }
      else if (v.photo === 1) vehs.push({ photo: 1, n: typeof v.n === 'string' ? v.n.replace(/[^\w ]/g, '').slice(0, 20) : 'vehicle' });
      else return null;
    }
    return { figs: figs, vehs: vehs };
  }
  /** coins an army costs at the mission shop's prices (read from js/missions.js now): a person = 4 + each weapon he
   *  carries; a built-in vehicle by its type; a photographed vehicle at the photo price. null = cannot be priced. */
  function armyCost(a) {
    var MS = window.BBMissions;
    if (!a || !MS || typeof MS.personPrice !== 'function') return null;
    var parts = {};
    try { (window.Figure.BUILTINS || []).forEach(function (p) { parts[p.id] = p; }); } catch (e) { /* ignore */ }
    var c = 0;
    for (var i = 0; i < a.figs.length; i++) { var w = a.figs[i].w || []; c += MS.personPrice(w[0] || 'fists', w[1] || null); }
    for (i = 0; i < a.vehs.length; i++) {
      var v = a.vehs[i];
      if (v.b) { if (!parts[v.b]) return null; c += MS.vehiclePrice(parts[v.b]); }
      else c += MS.PHOTO_VEHICLE_PRICE;
    }
    return isFinite(c) ? c : null;
  }
  function builtinVehicleIds() {
    try { return (window.Figure.BUILTINS || []).filter(function (p) { return p.slot === 'vehicle'; }).map(function (p) { return p.id; }); } catch (e) { return []; }
  }

  /* ---------------- snapshots (binary) ----------------
   * header: u8 kind (1 delta, 2 full) · u32 seq · f64 host time (s) · u16 count
   * unit (14 bytes, +2 when riding): u16 nid · u16 x*4 · u16 y*4 · u8 flags · u8 yaw · u8 aim · u16 hp · u8 alt/2 · i8 vx/4 · i8 vy/4 [· u16 vehicle nid]
   * flags: 1 facing left · 2 moving · 4 hopping · 8 riding · 16 parachute · 32 dropping · 64 zzz · 128 ai */
  var F_LEFT = 1, F_MOVE = 2, F_HOP = 4, F_IN = 8, F_CHUTE = 16, F_DROP = 32, F_ZZZ = 64, F_AI = 128;
  var TAU = Math.PI * 2;
  function qa(a) { var x = a % TAU; if (x < 0) x += TAU; return Math.round(x / TAU * 256) & 255; }
  function dqa(q) { var a = q / 256 * TAU; return a > Math.PI ? a - TAU : a; }
  function encodeSnap(kind, seq, time, recs) {
    var n = recs.length, size = 15;
    for (var i = 0; i < n; i++) size += recs[i].inV ? 16 : 14;
    var buf = new ArrayBuffer(size), d = new DataView(buf), o = 0;
    d.setUint8(o, kind); o += 1; d.setUint32(o, seq >>> 0); o += 4; d.setFloat64(o, time); o += 8; d.setUint16(o, n); o += 2;
    for (i = 0; i < n; i++) {
      var r = recs[i];
      d.setUint16(o, r.nid); o += 2;
      d.setUint16(o, Math.max(0, Math.min(65535, Math.round(r.x * 4)))); o += 2;
      d.setUint16(o, Math.max(0, Math.min(65535, Math.round(r.y * 4)))); o += 2;
      d.setUint8(o, r.flags | (r.inV ? F_IN : 0)); o += 1;
      d.setUint8(o, qa(r.yaw)); o += 1;
      d.setUint8(o, qa(r.aim)); o += 1;
      d.setUint16(o, Math.max(0, Math.min(65535, Math.round(r.hp)))); o += 2;
      d.setUint8(o, Math.max(0, Math.min(255, Math.round(r.alt / 2)))); o += 1;
      d.setInt8(o, Math.max(-127, Math.min(127, Math.round(r.vx / 4)))); o += 1;
      d.setInt8(o, Math.max(-127, Math.min(127, Math.round(r.vy / 4)))); o += 1;
      if (r.inV) { d.setUint16(o, r.inV); o += 2; }
    }
    return buf;
  }
  /** decodes a snapshot; null if malformed (never throws) */
  function decodeSnap(buf) {
    try {
      if (!(buf instanceof ArrayBuffer) || buf.byteLength < 15) return null;
      var d = new DataView(buf), o = 0, kind = d.getUint8(0);
      if (kind !== 1 && kind !== 2) return null;
      var seq = d.getUint32(1), time = d.getFloat64(5), n = d.getUint16(13);
      if (!isFinite(time) || n > 400) return null;
      o = 15;
      var out = [];
      for (var i = 0; i < n; i++) {
        if (o + 14 > buf.byteLength) return null;
        var r = { nid: d.getUint16(o), x: d.getUint16(o + 2) / 4, y: d.getUint16(o + 4) / 4, flags: d.getUint8(o + 6), yaw: dqa(d.getUint8(o + 7)), aim: dqa(d.getUint8(o + 8)),
          hp: d.getUint16(o + 9), alt: d.getUint8(o + 11) * 2, vx: d.getInt8(o + 12) * 4, vy: d.getInt8(o + 13) * 4, inV: 0 };
        o += 14;
        if (r.flags & F_IN) { if (o + 2 > buf.byteLength) return null; r.inV = d.getUint16(o); o += 2; }
        out.push(r);
      }
      if (o !== buf.byteLength) return null;
      return { kind: kind, seq: seq, time: time, units: out };
    } catch (e) { return null; }
  }

  /* ---------------- order validation (shape only; ownership is checked by the host's game) ---------------- */
  function validOrder(m) {
    if (!m || !ORDER_TYPES[m.type] || !isInt(m.seq, 0, 1e9)) return null;
    if (!Array.isArray(m.units) || m.units.length > 60) return null;
    var units = [];
    for (var i = 0; i < m.units.length; i++) { if (!isInt(m.units[i], 1, 65535)) return null; if (units.indexOf(m.units[i]) < 0) units.push(m.units[i]); }
    var o = { seq: m.seq, type: m.type, units: units };
    if (m.type === 'move') { if (!isNum(m.x, -100, 6000) || !isNum(m.y, -100, 4000)) return null; o.x = m.x; o.y = m.y; if (m.q === 1) o.q = 1; }
    if (m.type === 'attack' || m.type === 'enter') { if (!isInt(m.target, 1, 65535)) return null; o.target = m.target; }
    if (m.type === 'attackProp') { if (!isInt(m.prop, 0, 1e6)) return null; o.prop = m.prop; }
    if (m.type === 'drive') { if (!isNum(m.dx, -1.01, 1.01) || !isNum(m.dy, -1.01, 1.01)) return null; o.dx = m.dx; o.dy = m.dy; }
    return o;
  }

  /* ---------------- session ---------------- */
  function Session(role, E, o) {
    var S = this;
    S.role = role; S.E = E; S.code = E.code; S.mode = o.mode; S.me = o.me || null; S.phase = 'lobby';
    S.settings = { terrain: 'winter', map: 'small', budget: 'medium', fog: true, gm: 'battle', clock: 8 };
    S.players = {};          // id -> player
    S.byPeer = {};           // host: peer -> id
    S.handlers = {};
    S.sprites = {};          // id -> { f: [canvas], v: [canvas] } (received sprites, memory only)
    S.inbox = {};            // host: id -> { k: { i: { of, parts[] } } } partial sprite uploads
    S.lastEmote = {};
    S.orderCount = {};       // host: id -> [window start, count]
    S.closed = false;
    S.stats = { rejected: 0, orders: 0, forged: 0, ordersDropped: 0 };
    E.on('message', function (peer, ch, m) { if (S.closed) return; if (ch === 'ctl') S.onCtl(peer, m); else S.emit('snap', m, peer); });
    E.on('lost', function (peer, why) { if (!S.closed) S.onLost(peer, why); });
    E.on('fail', function (why) { if (!S.closed) S.emit('fail', why); });
  }
  Session.prototype.on = function (ev, fn) { (this.handlers[ev] = this.handlers[ev] || []).push(fn); return this; };
  Session.prototype.off = function (ev, fn) { var l = this.handlers[ev]; if (l) { var i = l.indexOf(fn); if (i >= 0) l.splice(i, 1); } };
  Session.prototype.emit = function (ev) {
    var a = Array.prototype.slice.call(arguments, 1), l = (this.handlers[ev] || []).slice();
    for (var i = 0; i < l.length; i++) { try { l[i].apply(null, a); } catch (e) { try { console.warn('online', ev, e); } catch (er) { /* ignore */ } } }
  };
  Session.prototype.limits = function () { return { p: CAPS.p, v: CAPS.v, coins: BUDGETS[this.settings.budget] || BUDGETS.medium }; };
  Session.prototype.budget = function () { return BUDGETS[this.settings.budget] || BUDGETS.medium; };
  /** a validated army within the caps AND the coin budget, or null */
  Session.prototype.fits = function (a) { var c = a ? armyCost(a) : null; return c != null && c <= this.budget() ? c : null; };
  Session.prototype.seats = function () { return seatsOf(this.mode); };
  Session.prototype.player = function (id) { return this.players[id] || null; };
  Session.prototype.list = function () { var S = this; return Object.keys(S.players).map(function (k) { return S.players[k]; }).sort(function (a, b) { return a.seat - b.seat; }); };
  Session.prototype.mine = function () { return this.players[this.me] || null; };
  Session.prototype.publicPlayers = function () {
    return this.list().map(function (p) { return { id: p.id, seat: p.seat, team: p.team, name: p.name, ready: !!p.ready, conn: !!p.conn, zzz: !!p.zzz, ai: !!p.ai, nf: p.army ? p.army.figs.length : 0, nv: p.army ? p.army.vehs.length : 0, c: p.army ? (armyCost(p.army) || 0) : 0, locked: !!(p.army && p.armyDone) }; });
  };
  Session.prototype.allReady = function () {
    var l = this.list();
    return l.length === this.seats().length && l.every(function (p) { return p.ready && p.conn && p.armyDone; });
  };
  Session.prototype.freeSeat = function (team) {
    var S = this, seats = S.seats(), used = {};
    S.list().forEach(function (p) { used[p.seat] = true; });
    for (var i = 0; i < seats.length; i++) if (!used[i] && (!team || seats[i] === team)) return i;
    return -1;
  };

  /* ---------- host ---------- */
  Session.prototype.hostInit = function (name) {
    var S = this;
    S.me = 'p0';
    S.players.p0 = { id: 'p0', seat: 0, team: S.seats()[0], name: name, ready: false, conn: true, host: true, army: null, armyDone: false };
    S.nextId = 1;
  };
  Session.prototype.broadcastLobby = function () {
    if (this.role !== 'host') return;
    this.E.broadcast({ t: 'lobby', phase: this.phase, settings: this.settings, players: this.publicPlayers(), mode: this.mode });
    this.emit('lobby');
  };
  Session.prototype.sendTo = function (id, m) { var p = this.players[id]; if (p && p.peer) this.E.send(p.peer, m); };
  Session.prototype.reject = function (why, peer) { this.stats.rejected++; this.lastReject = why; this.emit('rejected', why, peer); };
  Session.prototype.onCtl = function (peer, m) {
    var S = this;
    if (S.role === 'host') {
      var id = S.byPeer[peer], p = id ? S.players[id] : null;
      if (m.t === 'hello') { S.onHello(peer, m); return; }
      if (!p) { S.reject('nohello', peer); return; }
      switch (m.t) {
        case 'seat': S.onSeat(p, m); break;
        case 'ready': if (S.phase === 'lobby' && typeof m.on === 'boolean') { p.ready = m.on && p.armyDone; S.broadcastLobby(); } else S.reject('ready', peer); break;
        case 'army': S.onArmy(p, m); break;
        case 'spr': S.onSprite(p, m); break;
        case 'place': S.emit('place', p, m); break;
        case 'o': S.onOrder(p, m); break;
        case 'pause': if (typeof m.on === 'boolean') S.emit('pauseReq', p, m.on); break;
        case 'emote': S.onEmote(p, m); break;
        case 'resync': S.emit('resync', p); break;
        case 'bye': S.E.drop(peer); break;
        default: S.reject('type', peer);
      }
      return;
    }
    // guest
    S.onHostMsg(m);
  };
  Session.prototype.onHello = function (peer, m) {
    var S = this, name = cleanName(m.name);
    if (S.byPeer[peer]) { S.reject('hello', peer); return; }   // already in: a second hello is ignored
    if (!name) { S.reject('hello', peer); S.E.send(peer, { t: 'no', why: 'name' }); setTimeout(function () { S.E.drop(peer); }, 300); return; }
    // rejoin: same name, not connected
    var back = S.list().filter(function (p) { return !p.conn && !p.host && p.name === name; })[0];
    if (!back && S.phase !== 'lobby') { S.E.send(peer, { t: 'no', why: 'started' }); setTimeout(function () { S.E.drop(peer); }, 300); return; }
    if (!back && S.list().some(function (p) { return p.name === name; })) name = (name.slice(0, 10) + S.nextId);
    var p = back;
    if (!p) {
      var seat = S.freeSeat();
      if (seat < 0) { S.E.send(peer, { t: 'full' }); setTimeout(function () { S.E.drop(peer); }, 300); return; }
      var id = 'p' + (S.nextId++);
      p = S.players[id] = { id: id, seat: seat, team: S.seats()[seat], name: name, ready: false, conn: true, army: null, armyDone: false };
    }
    p.peer = peer; p.conn = true; S.byPeer[peer] = p.id;
    S.E.send(peer, { t: 'welcome', you: p.id, mode: S.mode, phase: S.phase, settings: S.settings, players: S.publicPlayers() });
    // the armies (and sprites) of everyone else
    S.list().forEach(function (o) { if ((o.id !== p.id || back) && o.armyDone) S.relayArmy(o, p.id); });   // a rejoining player gets his own army back too
    if (back) { S.emit('rejoin', p); }
    S.broadcastLobby();
    S.emit('join', p);
  };
  Session.prototype.onSeat = function (p, m) {
    var S = this;
    if (S.phase !== 'lobby' || S.seats().indexOf(m.team) < 0) { S.reject('seat'); return; }
    if (p.team === m.team) return;
    var seat = S.freeSeat(m.team);
    if (seat < 0) { S.reject('seatfull'); return; }
    p.seat = seat; p.team = m.team; p.ready = false;
    S.broadcastLobby();
  };
  Session.prototype.onArmy = function (p, m) {
    var S = this;
    if (S.phase !== 'lobby') { S.reject('army'); return; }
    var a = validArmy(m, S.limits(), builtinVehicleIds());
    if (!a) { S.reject('army'); return; }
    if (S.fits(a) == null) {   // GM: over the coin budget (his client is not trusted): "too many coins" on his screen
      S.reject('coins');
      p.army = null; p.armyDone = false; p.ready = false; delete S.sprites[p.id]; delete S.inbox[p.id];
      S.sendTo(p.id, { t: 'armyNo', why: 'coins' });
      S.broadcastLobby();
      return;
    }
    p.army = a; p.armyDone = false; p.ready = false; p.bytes = 0;
    S.inbox[p.id] = { f: {}, v: {} };
    S.sprites[p.id] = { f: [], v: [] };
    S.checkArmyDone(p);
    S.broadcastLobby();
  };
  /** sprite chunk: validated, assembled, PNG-checked, decoded into a canvas */
  Session.prototype.onSprite = function (p, m) {
    var S = this;
    if (!p.army || S.phase !== 'lobby') { S.reject('spr'); return; }
    var list = m.k === 'f' ? p.army.figs : m.k === 'v' ? p.army.vehs : null;
    if (!list || !isInt(m.i, 0, 63) || m.i >= list.length || (m.k === 'v' && !list[m.i].photo) || !isInt(m.of, 1, 40) || !isInt(m.n, 0, 39) || m.n >= m.of || !str(m.d, CHUNK + 4)) { S.reject('spr'); return; }
    var box = S.inbox[p.id][m.k], e = box[m.i] = box[m.i] || { of: m.of, parts: [], got: 0 };
    if (e.of !== m.of || e.parts[m.n] != null || e.done) { S.reject('spr'); return; }
    e.parts[m.n] = m.d; e.got++;
    p.bytes = (p.bytes || 0) + m.d.length * 0.75;
    if (p.bytes > PLAYER_CAP) { S.reject('cap'); p.army = null; p.armyDone = false; S.broadcastLobby(); return; }
    if (e.got < e.of) return;
    e.done = true;
    var bytes = b64ToBytes(e.parts.join(''));
    var info = pngInfo(bytes, m.k === 'f' ? FIG_MAX : VEH_MAX);
    if (!info) { S.reject('png'); e.bad = true; return; }
    pngToCanvas(bytes).then(function (c) {
      if (!S.sprites[p.id] || !p.army) return;
      S.sprites[p.id][m.k][m.i] = c;
      e.b64 = e.parts.join(''); e.parts = null;
      S.checkArmyDone(p);
    }, function () { S.reject('png'); });
  };
  Session.prototype.checkArmyDone = function (p) {
    var S = this, sp = S.sprites[p.id];
    if (!p.army || !sp) return;
    var ok = p.army.figs.every(function (f, i) { return !!sp.f[i]; }) && p.army.vehs.every(function (v, i) { return !v.photo || !!sp.v[i]; });
    if (ok && !p.armyDone) {
      p.armyDone = true;
      S.list().forEach(function (o) { if (o.id !== p.id && o.conn && !o.host) S.relayArmy(p, o.id); });
      S.broadcastLobby();
      S.emit('army', p);
    }
  };
  /** host -> one guest: an army and its sprites (as received, re-chunked) */
  Session.prototype.relayArmy = function (p, toId) {
    var S = this, to = S.players[toId];
    if (!to || !to.peer || !p.army) return;
    S.E.send(to.peer, { t: 'army', from: p.id, figs: p.army.figs, vehs: p.army.vehs });
    var send = function (k, i, b64) {
      var of = Math.max(1, Math.ceil(b64.length / CHUNK));
      for (var n = 0; n < of; n++) S.E.send(to.peer, { t: 'spr', from: p.id, k: k, i: i, n: n, of: of, d: b64.slice(n * CHUNK, (n + 1) * CHUNK) });
    };
    var own = p.host ? S.ownB64 : S.inbox[p.id];
    if (!own) return;
    ['f', 'v'].forEach(function (k) { Object.keys(own[k] || {}).forEach(function (i) { var e = own[k][i]; if (e && e.b64) send(k, +i, e.b64); }); });
  };
  Session.prototype.onOrder = function (p, m) {
    var S = this, t = now(), w = S.orderCount[p.id] || (S.orderCount[p.id] = [t, 0]);
    if (t - w[0] > 1000) { w[0] = t; w[1] = 0; }
    if (++w[1] > 30) { S.stats.ordersDropped++; return; }   // 30 orders / s per player
    var o = validOrder(m);
    if (!o) { S.reject('order'); return; }
    S.stats.orders++;
    S.emit('order', p, o);
  };
  Session.prototype.onEmote = function (p, m) {
    var S = this, t = now();
    if (!isInt(m.k, 0, 3)) { S.reject('emote'); return; }
    if (t - (S.lastEmote[p.id] || -1e9) < 1900) return;   // 1 per 2 s
    S.lastEmote[p.id] = t;
    var u = isInt(m.u, 1, 65535) ? m.u : 0;
    S.E.broadcast({ t: 'emote', id: p.id, k: m.k, u: u });
    S.emit('emote', p.id, m.k, u);
  };
  Session.prototype.onLost = function (peer, why) {
    var S = this;
    if (S.role === 'host') {
      var id = S.byPeer[peer], p = id && S.players[id];
      delete S.byPeer[peer];
      if (!p) return;
      p.conn = false; p.peer = null; p.ready = false;
      if (S.phase === 'lobby') { delete S.players[id]; delete S.sprites[id]; delete S.inbox[id]; }
      else { p.lostAt = now(); S.E.setLobbyOpen(true); }   // keep listening (slow poll) so he can rejoin with the same code + name
      S.broadcastLobby();
      S.emit('lost', p);
    } else { S.hostGone = true; S.emit('hostLost', why); }
  };
  /* host: settings / seats / go */
  Session.prototype.setSettings = function (o) {
    var S = this;
    if (S.role !== 'host' || S.phase !== 'lobby') return;
    if (o.terrain && TERRAINS.indexOf(o.terrain) >= 0) S.settings.terrain = o.terrain;
    var st = S.settings, budget = null;
    // GM: the game mode; each brings its default clock, and the clock its budget + map (each can be changed after)
    if (o.gm && GAME_MODES.indexOf(o.gm) >= 0 && o.gm !== st.gm) {
      st.gm = o.gm;
      if (CLOCKS[o.gm]) { st.clock = CLOCK_DEF[o.gm]; var pr = clockPreset(st.clock); budget = pr.budget; st.map = pr.map; }
      else { budget = 'medium'; st.map = 'small'; }
    }
    if (o.clock != null && clockOK(st.gm, o.clock)) { st.clock = o.clock; var pc = clockPreset(o.clock); budget = pc.budget; st.map = pc.map; }
    var ob = o.budget || ARMY_ALIAS[o.army];
    if (ob && BUDGETS[ob]) { budget = ob; st.map = budgetMap(ob); }
    if (o.map && MAPS[o.map]) st.map = o.map;
    if (budget && budget !== st.budget) {
      st.budget = budget;
      // armies that no longer fit the budget must be picked again
      S.list().forEach(function (p) { if (p.army && S.fits(p.army) == null) { p.army = null; p.armyDone = false; p.ready = false; if (p.id === S.me) S.myArmy = null; else if (p.conn) S.sendTo(p.id, { t: 'armyNo', why: 'coins' }); } });
    }
    if (typeof o.fog === 'boolean') st.fog = o.fog;
    S.broadcastLobby();
  };

  /* ---------- guest ---------- */
  Session.prototype.onHostMsg = function (m) {
    var S = this;
    switch (m.t) {
      case 'welcome':
        if (!str(m.you, 8)) return;
        S.me = m.you; S.phase = str(m.phase, 10) ? m.phase : 'lobby';
        S.applyLobby(m); S.emit('welcome'); break;
      case 'lobby': S.applyLobby(m); S.emit('lobby'); break;
      case 'army': S.onRelayArmy(m); break;
      case 'spr': S.onRelaySprite(m); break;
      case 'full': case 'no': S.emit('refused', m.t === 'full' ? 'full' : (str(m.why, 20) ? m.why : 'no')); break;
      case 'armyNo': S.myArmy = null; S.emit('armyNo', m.why === 'coins' ? 'coins' : 'army'); break;
      default: S.emit('host', m);
    }
  };
  Session.prototype.applyLobby = function (m) {
    var S = this;
    if (m.settings && typeof m.settings === 'object') {
      var st = m.settings;
      if (TERRAINS.indexOf(st.terrain) >= 0) S.settings.terrain = st.terrain;
      if (MAPS[st.map]) S.settings.map = st.map;
      if (BUDGETS[st.budget]) S.settings.budget = st.budget;
      if (typeof st.fog === 'boolean') S.settings.fog = st.fog;
      if (GAME_MODES.indexOf(st.gm) >= 0) S.settings.gm = st.gm;
      if (isInt(st.clock, 1, 60) && (st.gm === 'battle' || clockOK(st.gm, st.clock))) S.settings.clock = st.clock;
    }
    if (FORMATS[m.mode]) S.mode = m.mode;
    if (str(m.phase, 10)) S.phase = m.phase;
    if (!Array.isArray(m.players) || m.players.length > 4) return;
    var keep = {};
    m.players.forEach(function (q) {
      if (!q || !str(q.id, 8) || !isInt(q.seat, 0, 3) || S.seats().indexOf(q.team) < 0) return;
      var p = S.players[q.id] || (S.players[q.id] = { id: q.id });
      p.seat = q.seat; p.team = q.team; p.name = cleanName(q.name) || p.name || '???'; p.ready = !!q.ready; p.conn = !!q.conn; p.zzz = !!q.zzz; p.ai = !!q.ai;
      p.nf = isInt(q.nf, 0, CAPS.p) ? q.nf : 0; p.nv = isInt(q.nv, 0, CAPS.v) ? q.nv : 0; p.c = isInt(q.c, 0, 9999) ? q.c : 0; p.armyDone = !!q.locked;
      keep[q.id] = true;
    });
    Object.keys(S.players).forEach(function (k) { if (!keep[k]) { delete S.players[k]; delete S.sprites[k]; } });
  };
  Session.prototype.onRelayArmy = function (m) {
    var S = this;
    if (!str(m.from, 8) || (m.from === S.me && S.myArmy)) return;
    var a = validArmy(m, CAPS, builtinVehicleIds());
    if (!a) { S.reject('army'); return; }
    var p = S.players[m.from] || (S.players[m.from] = { id: m.from });
    p.army = a;
    S.inbox[m.from] = { f: {}, v: {} };
    S.sprites[m.from] = { f: [], v: [] };
    S.emit('lobby');
  };
  Session.prototype.onRelaySprite = function (m) {
    var S = this, p = str(m.from, 8) && S.players[m.from];
    if (!p || !p.army || !S.inbox[m.from]) { S.reject('spr'); return; }
    var list = m.k === 'f' ? p.army.figs : m.k === 'v' ? p.army.vehs : null;
    if (!list || !isInt(m.i, 0, 63) || m.i >= list.length || !isInt(m.of, 1, 40) || !isInt(m.n, 0, 39) || m.n >= m.of || !str(m.d, CHUNK + 4)) { S.reject('spr'); return; }
    var box = S.inbox[m.from][m.k], e = box[m.i] = box[m.i] || { of: m.of, parts: [], got: 0 };
    if (e.of !== m.of || e.parts[m.n] != null) { S.reject('spr'); return; }
    e.parts[m.n] = m.d; e.got++;
    if (e.got < e.of) return;
    var bytes = b64ToBytes(e.parts.join('')); e.parts = [];
    if (!pngInfo(bytes, m.k === 'f' ? FIG_MAX : VEH_MAX)) { S.reject('png'); return; }
    pngToCanvas(bytes).then(function (c) { if (S.sprites[m.from]) { S.sprites[m.from][m.k][m.i] = c; S.emit('sprite', m.from, m.k, m.i); S.emit('lobby'); } }, function () { S.reject('png'); });
  };

  /** every army's sprites are here and decoded (deploy waits for this, e.g. after a rejoin) */
  Session.prototype.spritesReady = function () {
    var S = this;
    return S.list().every(function (p) {
      var a = p.id === S.me && S.myArmy ? null : p.army, sp = S.sprites[p.id];
      if (p.id === S.me && S.myArmy) return true;
      if (!a || !sp) return false;
      return a.figs.every(function (f, i) { return !!sp.f[i]; }) && a.vehs.every(function (v, i) { return !v.photo || !!sp.v[i]; });
    });
  };
  /* ---------- both ---------- */
  Session.prototype.send = function (m) { if (this.role === 'guest') return this.E.send(this.E.hostPeer, m); return false; };
  Session.prototype.setSeat = function (team) {
    var S = this;
    if (S.role === 'host') { S.onSeat(S.players[S.me], { team: team }); return; }
    S.send({ t: 'seat', team: team });
  };
  Session.prototype.setReady = function (on) {
    var S = this, p = S.mine();
    if (!p) return;
    if (S.role === 'host') { p.ready = !!on && p.armyDone; S.broadcastLobby(); return; }
    S.send({ t: 'ready', on: !!on });
  };
  /** lock this player's army: figs [{name, w, canvas}], vehs [{b} | {n, canvas}] -> sprites go to the host as PNG chunks */
  Session.prototype.lockArmy = function (figs, vehs) {
    var S = this, p = S.mine();
    var msg = { t: 'army', figs: figs.map(function (f) { return { name: f.name, w: f.w }; }), vehs: vehs.map(function (v) { return v.b ? { b: v.b } : { photo: 1, n: v.n }; }) };
    var all = [];
    figs.forEach(function (f, i) { all.push(canvasToPng(f.canvas).then(function (b) { return { k: 'f', i: i, b: b }; })); });
    vehs.forEach(function (v, i) { if (!v.b) all.push(canvasToPng(v.canvas).then(function (b) { return { k: 'v', i: i, b: b }; })); });
    return Promise.all(all).then(function (list) {
      var total = 0;
      list.forEach(function (x) { total += x.b ? x.b.length : 0; });
      if (list.some(function (x) { return !x.b || x.b.length > SPRITE_CAP; }) || total > PLAYER_CAP) throw new Error('too big');
      var store = { f: {}, v: {} };
      list.forEach(function (x) { store[x.k][x.i] = { b64: bytesToB64(x.b) }; });
      S.myArmy = { figs: figs, vehs: vehs };
      S.sprites[S.me] = { f: figs.map(function (f) { return f.canvas; }), v: vehs.map(function (v) { return v.canvas || null; }) };
      if (S.role === 'host') {
        var a = validArmy(msg, S.limits(), builtinVehicleIds());
        if (!a || S.fits(a) == null) throw new Error('army');
        p.army = a; p.armyDone = false; p.ready = false;
        S.ownB64 = store;
        S.checkArmyDone(p);
        return total;
      }
      S.send(msg);
      ['f', 'v'].forEach(function (k) {
        Object.keys(store[k]).forEach(function (i) {
          var b64 = store[k][i].b64, of = Math.max(1, Math.ceil(b64.length / CHUNK));
          for (var n = 0; n < of; n++) S.send({ t: 'spr', k: k, i: +i, n: n, of: of, d: b64.slice(n * CHUNK, (n + 1) * CHUNK) });
        });
      });
      return total;
    });
  };
  Session.prototype.emote = function (k, u) {
    var S = this, t = now();
    if (t - (S.myEmoteT || -1e9) < 2000) return false;
    S.myEmoteT = t;
    if (S.role === 'host') { S.lastEmote[S.me] = t; S.E.broadcast({ t: 'emote', id: S.me, k: k, u: u || 0 }); S.emit('emote', S.me, k, u || 0); return true; }
    S.send({ t: 'emote', k: k, u: u || 0 });
    return true;
  };
  Session.prototype.leave = function () {
    var S = this;
    if (S.closed) return;
    S.closed = true;
    var host = S.role === 'host', gone = !!S.hostGone;
    var st = Promise.resolve();
    try { if (!host) S.send({ t: 'bye' }); else st = S.E.setState('closed'); } catch (e) { /* ignore */ }
    // the host's "closed" removes the room (no separate leave); a guest whose host has gone has no room to leave
    setTimeout(function () { Promise.resolve(st).then(function () { try { S.E.close(host || gone); } catch (e) { /* ignore */ } }); }, 120);
    S.emit('closed');
  };

  function host(name, mode) {
    if (!NET() || !NET().available()) return Promise.reject(new Error('offline'));
    if (!FORMATS[mode] || !cleanName(name)) return Promise.reject(new Error('bad'));
    return NET().host(name, mode).then(function (E) {
      var S = new Session('host', E, { mode: mode });
      S.hostInit(name);
      return S;
    });
  }
  function join(code, name) {
    if (!NET() || !NET().available()) return Promise.reject(new Error('offline'));
    if (!cleanName(name)) return Promise.reject(Object.assign(new Error('name'), { code: 'name' }));
    return NET().join(code, name).then(function (E) {
      var S = new Session('guest', E, { mode: E.mode });
      return new Promise(function (res, rej) {
        var to = setTimeout(function () { S.leave(); rej(Object.assign(new Error('connect'), { code: 'connect' })); }, 9000);
        S.on('welcome', function () { clearTimeout(to); res(S); });
        S.on('refused', function (why) { clearTimeout(to); S.leave(); rej(Object.assign(new Error(why), { code: why === 'full' ? 'full' : 'refused' })); });
        S.send({ t: 'hello', v: 1, name: name });
      });
    });
  }

  window.BBOnline = {
    available: function () { return !!(NET() && NET().available()); },
    host: host, join: join,
    FORMATS: FORMATS, ZONES: ZONES, MAPS: MAPS, TERRAINS: TERRAINS, WEAPON_KINDS: WEAPON_KINDS, GRACE: GRACE,
    BUDGETS: BUDGETS, CAPS: CAPS, GAME_MODES: GAME_MODES, CLOCKS: CLOCKS, CLOCK_DEF: CLOCK_DEF, armyCost: armyCost, clockPreset: clockPreset,
    zoneOf: zoneOf, seatsOf: seatsOf, cleanName: cleanName,
    encodeSnap: encodeSnap, decodeSnap: decodeSnap, validOrder: validOrder, validArmy: validArmy, pngInfo: pngInfo, b64ToBytes: b64ToBytes,
    FLAGS: { LEFT: F_LEFT, MOVE: F_MOVE, HOP: F_HOP, IN: F_IN, CHUTE: F_CHUTE, DROP: F_DROP, ZZZ: F_ZZZ, AI: F_AI },
    isNum: isNum, isInt: isInt
  };
})();
