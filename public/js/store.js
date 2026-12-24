/* Brick Battle — window.Store (Agent A)
 * Saving: cloud (claude.use("db") + claude.use("assets")) with a local
 * IndexedDB mode (and an in-memory fallback) that works with no window.claude.
 * Third backend, "server": the game's own website (brickbattle-web). Only when there is no
 * window.claude AND the page carries <meta name="bb-server"> (the server injects it into
 * index.html) Store probes GET /api/me: a user -> mode "server" (every call goes to the API);
 * user null -> the sign-in screen (or guest = local); probe failure -> local, as before.
 * Opened as a file, from a plain static server or inside the Claude artifact nothing is
 * probed, so those paths behave exactly as before.
 * Classic script, no modules. All public methods return promises except partUrl.
 */
(function () {
  'use strict';

  var DEFAULT_SETTINGS = { speak: true, readingLevel: 2 };
  var READ_TIMEOUT = 10000;
  var WRITE_TIMEOUT = 30000;
  var IDB_OPEN_TIMEOUT = 4000;
  var STORES = ['parts', 'blobs', 'figures', 'scenes', 'settings'];
  var KINDS = { parts: 1, figures: 1, scenes: 1 };

  // ---------------------------------------------------------------- helpers
  function uuid() {
    try {
      if (window.crypto && typeof window.crypto.randomUUID === 'function') return window.crypto.randomUUID();
    } catch (e) { /* fall through */ }
    var b = new Uint8Array(16);
    try { window.crypto.getRandomValues(b); } catch (e) {
      for (var i = 0; i < 16; i++) b[i] = (Math.random() * 256) | 0;
    }
    b[6] = (b[6] & 15) | 64; b[8] = (b[8] & 63) | 128;
    var h = '';
    for (var j = 0; j < 16; j++) {
      h += (b[j] + 256).toString(16).slice(1);
      if (j === 3 || j === 5 || j === 7 || j === 9) h += '-';
    }
    return h;
  }

  // Deep plain copy (drops undefined, functions; unfreezes snapshot data).
  function plain(o) {
    if (o === undefined || o === null) return o;
    return JSON.parse(JSON.stringify(o));
  }

  function mkError(what, e) {
    var code = e && e.code ? String(e.code) : '';
    var msg = (e && e.message) ? e.message : (code || String(e || 'error'));
    var err = new Error(what + ': ' + msg);
    if (code) err.code = code;
    err.cause = e;
    return err;
  }

  function withTimeout(p, ms, what) {
    return new Promise(function (resolve, reject) {
      var done = false;
      var t = setTimeout(function () {
        if (done) return;
        done = true;
        var err = new Error(what + ': timed out');
        err.code = 'timeout';
        reject(err);
      }, ms);
      Promise.resolve(p).then(function (v) {
        if (done) return;
        done = true; clearTimeout(t); resolve(v);
      }, function (e) {
        if (done) return;
        done = true; clearTimeout(t); reject(e);
      });
    });
  }

  function delay(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

  // Retry once after a short randomized delay on a transient code.
  function retryOnce(fn, codes) {
    return Promise.resolve().then(fn).catch(function (e) {
      if (e && codes.indexOf(e.code) >= 0) {
        return delay(300 + Math.random() * 700).then(fn);
      }
      throw e;
    });
  }

  function sortNewest(list) {
    list.sort(function (a, b) {
      var ta = (a && (a.updatedAt || a.createdAt)) || 0;
      var tb = (b && (b.updatedAt || b.createdAt)) || 0;
      return tb - ta;
    });
    return list;
  }

  function str(v, max) {
    v = (v === undefined || v === null) ? '' : String(v);
    return v.length > max ? v.slice(0, max) : v;
  }

  // One write at a time per document key.
  var queues = {};
  function enqueue(key, fn) {
    var prev = queues[key] || Promise.resolve();
    var next = prev.then(fn, fn);
    var tail = next.then(function () {}, function () {});
    queues[key] = tail;
    tail.then(function () { if (queues[key] === tail) delete queues[key]; });
    return next;
  }

  // ------------------------------------------------------- local backends
  function memoryBackend() {
    var maps = {};
    STORES.forEach(function (s) { maps[s] = new Map(); });
    return {
      kind: 'memory',
      getAll: function (s) { return Promise.resolve(Array.from(maps[s].values())); },
      get: function (s, k) { return Promise.resolve(maps[s].has(k) ? maps[s].get(k) : undefined); },
      put: function (s, k, v) { maps[s].set(k, v); return Promise.resolve(); },
      del: function (s, k) { maps[s].delete(k); return Promise.resolve(); }
    };
  }

  function idbReq(req) {
    return new Promise(function (resolve, reject) {
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error || new Error('IndexedDB error')); };
    });
  }

  function idbBackend(db) {
    function tx(s, mode) { return db.transaction(s, mode).objectStore(s); }
    function txDone(t) {
      return new Promise(function (resolve, reject) {
        t.oncomplete = function () { resolve(); };
        t.onerror = function () { reject(t.error || new Error('IndexedDB write failed')); };
        t.onabort = function () { reject(t.error || new Error('IndexedDB write aborted')); };
      });
    }
    return {
      kind: 'idb',
      getAll: function (s) {
        return Promise.resolve().then(function () { return idbReq(tx(s, 'readonly').getAll()); });
      },
      get: function (s, k) {
        return Promise.resolve().then(function () { return idbReq(tx(s, 'readonly').get(k)); });
      },
      put: function (s, k, v) {
        return Promise.resolve().then(function () {
          var t = db.transaction(s, 'readwrite');
          t.objectStore(s).put(v, k);
          return txDone(t);
        });
      },
      del: function (s, k) {
        return Promise.resolve().then(function () {
          var t = db.transaction(s, 'readwrite');
          t.objectStore(s).delete(k);
          return txDone(t);
        });
      }
    };
  }

  function openLocal() {
    return new Promise(function (resolve) {
      var settled = false;
      function finish(b) { if (!settled) { settled = true; resolve(b); } }
      var timer = setTimeout(function () { finish(memoryBackend()); }, IDB_OPEN_TIMEOUT);
      try {
        if (!window.indexedDB) { clearTimeout(timer); finish(memoryBackend()); return; }
        var req = window.indexedDB.open('brickbattle', 1);
        req.onupgradeneeded = function () {
          var db = req.result;
          STORES.forEach(function (s) {
            if (!db.objectStoreNames.contains(s)) db.createObjectStore(s);
          });
        };
        req.onsuccess = function () {
          clearTimeout(timer);
          var db = req.result;
          if (settled) { try { db.close(); } catch (e) {} return; }
          try { db.onversionchange = function () { try { db.close(); } catch (e) {} }; } catch (e) {}
          // Smoke test: a transaction must be creatable.
          try { db.transaction('settings', 'readonly'); finish(idbBackend(db)); }
          catch (e) { finish(memoryBackend()); }
        };
        req.onerror = function () { clearTimeout(timer); finish(memoryBackend()); };
        req.onblocked = function () { /* wait for timeout */ };
      } catch (e) {
        clearTimeout(timer);
        finish(memoryBackend());
      }
    });
  }

  // ------------------------------------------------------------ state
  var local = null;            // backend
  var cloud = null;            // { db, assets }
  var mode = 'local';
  var reportedMode = null;     // mode returned by init()
  var listeners = [];
  var initP = null;
  var urlCache = {};           // partId -> objectURL (local blobs)
  var moveP = null;
  var srv = null;              // server mode: { user: {id, name}, uploads: bool }
  var site = null;             // on our own website but signed out: 'signin' | 'guest'
  var siteUploads = true;
  var siteRegistration = true;

  function ready() { return init(); }

  function fireMode() {
    listeners.slice().forEach(function (cb) {
      setTimeout(function () { try { cb(mode); } catch (e) { console.error(e); } }, 0);
    });
  }

  function startCloud() {
    var c;
    try { c = window.claude; } catch (e) { c = null; }
    if (!c || typeof c.use !== 'function') return;
    function use(name) {
      return Promise.resolve().then(function () { return c.use(name); }).catch(function () { return null; });
    }
    Promise.all([use('db'), use('assets')]).then(function (r) {
      if (!r[0] || !r[1] || cloud) return;
      cloud = { db: r[0], assets: r[1] };
      // Wait for local to be up (so localCount works) before switching.
      Promise.resolve(initP).then(function () {
        mode = 'cloud';
        fireMode();
      });
    });
  }

  function init() {
    if (initP) return initP;
    initP = (function () {
      startCloud();
      var lp = openLocal().then(function (b) {
        local = b;
        return null;
      });
      // only on our own website; elsewhere the chain is exactly as before
      if (!hasClaude() && onOwnServer()) {
        // v10: the service worker keeps the game's own files on the device, so the page opens with no network
        try { if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(function () {}); } catch (e) { /* ignore */ }
        return Promise.all([lp, probeServer()]);
      }
      setBbApi(false, null);
      return lp;
    })().then(function () {
      reportedMode = mode;
      return { mode: mode };
    });
    // Methods awaiting init() must get mode at call time, not init's snapshot.
    return initP;
  }

  // ------------------------------------------------------------ local ops
  function localBlobToUrl(id) {
    if (urlCache[id]) return Promise.resolve(urlCache[id]);
    return local.get('blobs', id).then(function (rec) {
      if (!rec) return '';
      var blob = rec instanceof Blob ? rec : new Blob([rec.buf], { type: rec.type || 'image/png' });
      if (!urlCache[id]) urlCache[id] = URL.createObjectURL(blob);
      return urlCache[id];
    }).catch(function () { return ''; });
  }

  function localGetBlob(id) {
    return local.get('blobs', id).then(function (rec) {
      if (!rec) return null;
      return rec instanceof Blob ? rec : new Blob([rec.buf], { type: rec.type || 'image/png' });
    });
  }

  function localList(kind) {
    return local.getAll(kind).then(function (arr) { return (arr || []).map(plain); });
  }

  function localListParts() {
    return localList('parts').then(function (parts) {
      return Promise.all(parts.map(function (p) { return localBlobToUrl(p.id); })).then(function () {
        return sortNewest(parts);
      });
    });
  }

  function revokeUrl(id) {
    if (urlCache[id]) {
      try { URL.revokeObjectURL(urlCache[id]); } catch (e) {}
      delete urlCache[id];
    }
  }

  // ------------------------------------------------------------ cloud ops
  var DB_RETRY = ['unavailable'];
  var ASSET_RETRY = ['store_unavailable'];

  function cloudGet(path) {
    return withTimeout(retryOnce(function () { return cloud.db.doc(path).get(); }, DB_RETRY),
      READ_TIMEOUT, 'read ' + path).catch(function (e) { throw mkError('read ' + path, e); });
  }

  // Reads a collection; an empty cached answer is not trusted as "empty".
  function cloudListRaw(name) {
    var coll = cloud.db.collection(name);
    var unsub = null;
    var p = new Promise(function (resolve, reject) {
      retryOnce(function () { return coll.get(); }, DB_RETRY).then(function (snap) {
        var cached = snap && snap.metadata && snap.metadata.fromCache;
        if (!cached || (snap.docs && snap.docs.length)) { resolve(snap); return; }
        var stop = false;
        var u = coll.onSnapshot(function (s) {
          if (stop) return;
          if (!s.metadata || !s.metadata.fromCache) {
            stop = true; resolve(s);
            if (unsub) unsub();
          }
        }, function (e) { stop = true; reject(e); });
        unsub = u;
        if (stop) unsub();
      }, reject);
    });
    return withTimeout(p, READ_TIMEOUT, 'read ' + name).then(function (snap) {
      return snap;
    }, function (e) {
      if (unsub) { try { unsub(); } catch (x) {} }
      throw mkError('read ' + name, e);
    });
  }

  function snapToObj(s) {
    var o = plain(s.data()) || {};
    if (!o.id) o.id = s.id;
    return o;
  }

  function cloudList(name) {
    return cloudListRaw(name).then(function (snap) {
      var out = [];
      (snap.docs || []).forEach(function (d) { if (d && d.exists !== false) out.push(snapToObj(d)); });
      return sortNewest(out);
    });
  }

  function cloudSet(path, data) {
    return enqueue(path, function () {
      return withTimeout(retryOnce(function () { return cloud.db.doc(path).set(data); }, DB_RETRY),
        WRITE_TIMEOUT, 'write ' + path);
    }).catch(function (e) { throw mkError('write ' + path, e); });
  }

  function cloudDel(path) {
    return enqueue(path, function () {
      return withTimeout(retryOnce(function () { return cloud.db.doc(path).delete(); }, DB_RETRY),
        WRITE_TIMEOUT, 'delete ' + path);
    }).catch(function (e) { throw mkError('delete ' + path, e); });
  }

  var UPLOAD_TYPES = { 'image/png': 1, 'image/jpeg': 1, 'image/webp': 1, 'image/gif': 1 };
  function cloudUpload(blob) {
    var type = UPLOAD_TYPES[blob.type] ? blob.type : 'image/png';
    return withTimeout(retryOnce(function () { return cloud.assets.upload(blob, { type: type }); }, ASSET_RETRY),
      60000, 'upload').catch(function (e) { throw mkError('upload', e); });
  }

  function cloudDeleteAsset(id) {
    if (!id) return Promise.resolve();
    return retryOnce(function () { return cloud.assets.delete(id); }, ASSET_RETRY)
      .catch(function (e) { console.warn('Store: asset delete failed', e); });
  }


  // ------------------------------------------------------------ server ops
  var PROBE_TIMEOUT = 4000;
  var GUEST_KEY = 'bb-guest';

  function hasClaude() {
    try { return !!(window.claude && typeof window.claude.use === 'function'); } catch (e) { return false; }
  }
  function onOwnServer() {
    try { return !!document.querySelector('meta[name="bb-server"]'); } catch (e) { return false; }
  }
  function guestChosen() {
    try { return window.localStorage.getItem(GUEST_KEY) === '1'; } catch (e) { return false; }
  }
  function setGuest(on) {
    try { if (on) window.localStorage.setItem(GUEST_KEY, '1'); else window.localStorage.removeItem(GUEST_KEY); } catch (e) { /* ignore */ }
  }

  // fetch with timeout; JSON in and out; CSRF header on everything. Rejects with err.code.
  function api(method, path, body, ms) {
    var ctl = null;
    try { ctl = new AbortController(); } catch (e) { ctl = null; }
    var o = { method: method, credentials: 'same-origin', cache: 'no-store', headers: { 'X-BB': '1' } };
    if (ctl) o.signal = ctl.signal;
    if (method !== 'GET') { o.headers['Content-Type'] = 'application/json'; o.body = JSON.stringify(body === undefined ? {} : body); }
    var t = null;
    var p = new Promise(function (resolve, reject) {
      t = setTimeout(function () {
        try { if (ctl) ctl.abort(); } catch (e) { /* ignore */ }
        var err = new Error(method + ' ' + path + ': timed out'); err.code = 'timeout'; reject(err);
      }, ms || READ_TIMEOUT);
      fetch(path, o).then(function (r) {
        return r.json().catch(function () { return {}; }).then(function (j) {
          if (r.ok) return resolve(j);
          var err = new Error(method + ' ' + path + ': ' + (j && j.error || r.status));
          err.code = (j && j.error) || ('http_' + r.status);
          err.status = r.status;
          if (j && j.retryAfter) err.retryAfter = j.retryAfter;
          if (r.status === 401 && err.code === 'signin' && mode === 'server') {
            try { window.dispatchEvent(new CustomEvent('bb-signin')); } catch (e) { /* ignore */ }
          }
          reject(err);
        });
      }, function (e) { var err = mkError(method + ' ' + path, e); err.code = err.code || 'network'; reject(err); });
    });
    return p.then(function (v) { clearTimeout(t); return v; }, function (e) { clearTimeout(t); throw e; });
  }

  // window.BB_API for the multiplayer code: { online, me, ready }. Set from the same /api/me answer.
  // Without the bb-server tag (Claude artifact, plain static copy) it stays { online:false, me:null }
  // and nothing is ever requested. `ready` resolves once the answer is in (at once when there is none).
  var bbApiDone = null;
  var bbApiReady = new Promise(function (r) { bbApiDone = r; });
  function setBbApi(online, me) {
    var o = { online: !!online, me: me ? { id: String(me.id), name: String(me.name) } : null, ready: bbApiReady };
    try { window.BB_API = o; } catch (e) { /* ignore */ }
    if (bbApiDone) { var d = bbApiDone; bbApiDone = null; d(o); }
    try { window.dispatchEvent(new CustomEvent('bb-api', { detail: o })); } catch (e) { /* ignore */ }
  }
  try { window.BB_API = { online: false, me: null, ready: bbApiReady }; } catch (e) { /* ignore */ }

  function probeServer() {
    return api('GET', '/api/me', undefined, PROBE_TIMEOUT).then(function (j) {
      if (!j || typeof j !== 'object' || !('user' in j)) { setBbApi(false, null); return; }
      // Vercel back end: accounts:false (no database or no SESSION_SECRET yet) -> plain guest /
      // local play with no sign-in screen at all, exactly like a static copy.
      if (j.accounts === false) { setBbApi(j.online === true, null); return; }
      siteUploads = j.uploads !== false;
      siteRegistration = j.registration !== false;
      if (j.user && j.user.id && j.user.name) {
        srv = { user: { id: String(j.user.id), name: String(j.user.name) }, uploads: siteUploads };
        mode = 'server';
        setGuest(false);
      } else {
        site = guestChosen() ? 'guest' : 'signin';
      }
      setBbApi(j.online === true, srv ? srv.user : null);
    }, function () { setBbApi(false, null); /* not our server after all: stay local, exactly as before */ });
  }

  function blobToB64(blob) {
    return blob.arrayBuffer().then(function (buf) {
      var b = new Uint8Array(buf), s = '', CH = 0x8000;
      for (var i = 0; i < b.length; i += CH) s += String.fromCharCode.apply(null, b.subarray(i, i + CH));
      return btoa(s);
    });
  }
  function b64ToBlob(b64) {
    var s = atob(String(b64 || '').replace(/^data:image\/png;base64,/, ''));
    var b = new Uint8Array(s.length);
    for (var i = 0; i < s.length; i++) b[i] = s.charCodeAt(i);
    return new Blob([b], { type: 'image/png' });
  }

  function serverList(kind) {
    return api('GET', '/api/' + kind).then(function (j) {
      var list = sortNewest((j && Array.isArray(j.items)) ? j.items.map(plain) : []);
      mirrorList(kind, list);   // v10: keep a copy on the device for playing with no network
      return list;
    });
  }
  function serverPath(kind, id) { return '/api/' + kind + '/' + encodeURIComponent(id); }
  function serverPut(kind, o) {
    return enqueue(kind + '/' + o.id, function () {
      return api('PUT', serverPath(kind, o.id), o, WRITE_TIMEOUT);
    }).then(function (j) {
      var it = plain((j && j.item) || o);
      try {   // v10: the offline copy follows every save
        if (local && kind !== 'parts') local.put(kind, it.id, it).then(function () {
          var ids = mirrorIds(kind); if (ids.indexOf(it.id) < 0) { ids.push(it.id); window.localStorage.setItem('bb-mirror:' + kind, JSON.stringify(ids)); }
        }).catch(function () {});
      } catch (e) { /* ignore */ }
      return it;
    });
  }
  function serverDel(kind, id) {
    return enqueue(kind + '/' + id, function () { return api('DELETE', serverPath(kind, id), {}, WRITE_TIMEOUT); })
      .then(function () { try { if (local && mirrorIds(kind).indexOf(id) >= 0) { local.del(kind, id).catch(function () {}); if (kind === 'parts') local.del('blobs', id).catch(function () {}); } } catch (e) { /* ignore */ } return undefined; });
  }
  function serverAddPart(input, id, blob) {
    return blobToB64(blob).then(function (b64) {
      var body = { slot: str(input.slot, 20), name: str(input.name, 40), w: Math.round(Number(input.w) || 0), h: Math.round(Number(input.h) || 0), png: b64 };
      if (id) body.id = id;
      if (input.createdAt) body.createdAt = input.createdAt;
      return api('POST', '/api/parts', body, 60000);
    }).then(function (j) { return plain(j.part); });
  }
  function settingsCacheKey() { return 'srv:' + (srv ? srv.user.id : ''); }

  /* ---- v10 offline copy -------------------------------------------------------------------------------------
   * With no network the website cannot reach the account, and the game then runs on this device's own storage
   * (exactly as a guest's does). So that the player's people, battles, progress and uploaded parts are there too,
   * every list read from the account is ALSO written to the device. Things made by a guest on this device are left
   * alone: only ids that came from the account before are removed when the account no longer has them.
   * What is changed while offline stays on the device; it is not sent to the account later. */
  function mirrorIds(kind) { try { return JSON.parse(window.localStorage.getItem('bb-mirror:' + kind) || '[]') || []; } catch (e) { return []; } }
  function mirrorList(kind, items) {
    if (!local || mode !== 'server' || !Array.isArray(items)) return;
    try {
      var ids = items.map(function (i) { return i.id; }), gone = mirrorIds(kind).filter(function (id) { return ids.indexOf(id) < 0; });
      var revs = {}; try { revs = JSON.parse(window.localStorage.getItem('bb-mirror:rev') || '{}') || {}; } catch (e) { revs = {}; }
      var p = Promise.resolve();
      items.forEach(function (it) {
        p = p.then(function () {
          if (kind !== 'parts') return local.put(kind, it.id, plain(it));
          if (it.builtin || !it.rev) return null;
          var part = plain(it);
          if (revs[it.id] === String(it.rev)) return local.put('parts', it.id, part);   // picture already on the device
          return fetch('/api/img/' + encodeURIComponent(it.id) + '?v=' + encodeURIComponent(it.rev), { credentials: 'same-origin' })
            .then(function (r) { if (!r.ok) throw new Error('img'); return r.arrayBuffer(); })
            .then(function (buf) { return local.put('blobs', it.id, { type: 'image/png', buf: buf }); })
            .then(function () { revs[it.id] = String(it.rev); return local.put('parts', it.id, part); });
        }).catch(function () { /* one item failed: carry on with the rest */ });
      });
      gone.forEach(function (id) {
        p = p.then(function () { return local.del(kind, id); }).then(function () { if (kind === 'parts') { delete revs[id]; return local.del('blobs', id); } }).catch(function () {});
      });
      p.then(function () {
        try { window.localStorage.setItem('bb-mirror:' + kind, JSON.stringify(ids)); if (kind === 'parts') window.localStorage.setItem('bb-mirror:rev', JSON.stringify(revs)); } catch (e) { /* ignore */ }
      });
    } catch (e) { /* the offline copy is a convenience: never let it break a read */ }
  }
  function mirrorSettings(o) {
    if (!local || mode !== 'server' || !o) return;
    var stars = function (x) { var n = Number(x && x.progress && x.progress.stars); return isFinite(n) ? n : 0; };
    local.get('settings', 'main').then(function (cur) {
      if (cur && stars(cur) > stars(o)) return;   // the device already holds more progress (played offline): keep it
      return local.put('settings', 'main', plain(o));
    }).catch(function () {});
  }

  // ------------------------------------------------------------ normalisers
  function makePart(input, id, assetId) {
    return {
      id: id,
      slot: str(input.slot, 20),
      name: str(input.name, 40),
      assetId: assetId || null,
      w: Math.round(Number(input.w) || 0),
      h: Math.round(Number(input.h) || 0),
      builtin: false,
      createdAt: Date.now()
    };
  }

  function normItem(obj) {
    var o = plain(obj) || {};
    if (!o.id) o.id = uuid();
    var now = Date.now();
    if (!o.createdAt) o.createdAt = now;
    o.updatedAt = now;
    return o;
  }

  function normSettings(s) {
    var o = Object.assign({}, DEFAULT_SETTINGS, plain(s) || {});
    o.speak = o.speak !== false;
    var r = Number(o.readingLevel);
    o.readingLevel = (r === 1 || r === 2 || r === 3) ? r : DEFAULT_SETTINGS.readingLevel;
    return o;
  }

  // ------------------------------------------------------------ public API
  function listParts() {
    return ready().then(function () {
      if (mode === 'server') return serverList('parts');
      return mode === 'cloud' ? cloudList('parts') : localListParts();
    });
  }

  function addPart(input) {
    input = input || {};
    return ready().then(function () {
      var blob = input.blob;
      if (!(blob instanceof Blob)) throw new Error('addPart: blob (PNG Blob) required');
      var id = uuid();
      if (mode === 'server') return serverAddPart(input, null, blob);
      if (mode === 'cloud') {
        return cloudUpload(blob).then(function (res) {
          var part = makePart(input, id, res.id);
          return cloudSet('parts/' + id, part).then(function () { return plain(part); }, function (e) {
            // No row points at the fresh asset: remove the orphan.
            cloudDeleteAsset(res.id);
            throw e;
          });
        });
      }
      var part = makePart(input, id, null);
      return blob.arrayBuffer().then(function (buf) {
        return enqueue('parts/' + id, function () {
          return local.put('blobs', id, { type: blob.type || 'image/png', buf: buf }).then(function () {
            return local.put('parts', id, part);
          });
        });
      }).then(function () {
        urlCache[id] = URL.createObjectURL(blob);
        return plain(part);
      });
    });
  }

  function updatePart(id, patch) {
    patch = patch || {};
    return ready().then(function () {
      if (mode === 'server') {
        var body = {};
        if ('name' in patch) body.name = str(patch.name, 40);
        if ('slot' in patch) body.slot = str(patch.slot, 20);
        return enqueue('parts/' + id, function () { return api('PUT', serverPath('parts', id), body, WRITE_TIMEOUT); })
          .then(function (j) { return plain(j.item); });
      }
      if (mode === 'cloud') {
        return cloudGet('parts/' + id).then(function (snap) {
          if (!snap.exists) throw new Error('updatePart: not found');
          var part = snapToObj(snap);
          if ('name' in patch) part.name = str(patch.name, 40);
          if ('slot' in patch) part.slot = str(patch.slot, 20);
          return cloudSet('parts/' + id, part).then(function () { return plain(part); });
        });
      }
      return enqueue('parts/' + id, function () {
        return local.get('parts', id).then(function (p) {
          if (!p) throw new Error('updatePart: not found');
          var part = plain(p);
          if ('name' in patch) part.name = str(patch.name, 40);
          if ('slot' in patch) part.slot = str(patch.slot, 20);
          return local.put('parts', id, part).then(function () { return plain(part); });
        });
      });
    });
  }

  function deletePart(id) {
    return ready().then(function () {
      if (mode === 'server') return serverDel('parts', id);
      if (mode === 'cloud') {
        return cloudGet('parts/' + id).then(function (snap) {
          var assetId = snap.exists ? (snap.data() || {}).assetId : null;
          return cloudDel('parts/' + id).then(function () { return cloudDeleteAsset(assetId); });
        }).then(function () { return undefined; });
      }
      return enqueue('parts/' + id, function () {
        return local.del('parts', id).then(function () { return local.del('blobs', id); });
      }).then(function () { revokeUrl(id); return undefined; });
    });
  }

  function partUrl(part) {
    if (!part) return '';
    if (part.assetId) return '/_blob/' + part.assetId;
    if (mode === 'server' && part.rev && part.id && !part.builtin) {
      return '/api/img/' + encodeURIComponent(part.id) + '?v=' + encodeURIComponent(part.rev);
    }
    if (part.id && urlCache[part.id]) return urlCache[part.id];
    if (typeof part.src === 'string') return part.src;
    if (typeof part.url === 'string') return part.url;
    return '';
  }

  function makeKindApi(kind) {
    return {
      list: function () {
        return ready().then(function () {
          if (mode === 'server') return serverList(kind);
          return mode === 'cloud' ? cloudList(kind) : localList(kind).then(sortNewest);
        });
      },
      save: function (obj) {
        return ready().then(function () {
          var o = normItem(obj);
          if (mode === 'server') return serverPut(kind, o);
          if (mode === 'cloud') {
            return cloudSet(kind + '/' + o.id, o).then(function () { return plain(o); });
          }
          return enqueue(kind + '/' + o.id, function () { return local.put(kind, o.id, o); })
            .then(function () { return plain(o); });
        });
      },
      del: function (id) {
        return ready().then(function () {
          if (mode === 'server') return serverDel(kind, id);
          if (mode === 'cloud') return cloudDel(kind + '/' + id).then(function () { return undefined; });
          return enqueue(kind + '/' + id, function () { return local.del(kind, id); })
            .then(function () { return undefined; });
        });
      }
    };
  }
  var figuresApi = makeKindApi('figures');
  var scenesApi = makeKindApi('scenes');

  function localGetSettings() {
    return local.get('settings', 'main').then(function (s) { return normSettings(s); })
      .catch(function () { return normSettings(null); });
  }

  // Never rejects: settings are not worth blocking the app for. On a cloud
  // read failure it falls back to the local copy (or defaults).
  function getSettings() {
    return ready().then(function () {
      if (mode === 'server') {
        // a per-account local copy is the fallback (never another account's or the guest's)
        var cached = function () {
          return local.get('settings', settingsCacheKey()).then(function (v) { return normSettings(v); })
            .catch(function () { return normSettings(null); });
        };
        return api('GET', '/api/settings').then(function (j) {
          if (!j || !j.settings) return cached();
          var o = normSettings(j.settings);
          enqueue('local:settings/' + settingsCacheKey(), function () { return local.put('settings', settingsCacheKey(), o); }).catch(function () {});
          mirrorSettings(o);
          return o;
        }, function (e) {
          console.warn('Store: settings read failed, using this account\'s local copy', e);
          return cached();
        });
      }
      if (mode === 'cloud') {
        return cloudGet('settings/main').then(function (snap) {
          return snap.exists ? normSettings(snap.data()) : localGetSettings();
        }, function (e) {
          console.warn('Store: settings read failed, using local', e);
          return localGetSettings();
        });
      }
      return localGetSettings();
    });
  }

  function saveSettings(s) {
    return ready().then(function () {
      var o = normSettings(s);
      if (mode === 'server') {
        enqueue('local:settings/' + settingsCacheKey(), function () { return local.put('settings', settingsCacheKey(), o); }).catch(function () {});
        mirrorSettings(o);
        return enqueue('settings/main', function () { return api('PUT', '/api/settings', o, WRITE_TIMEOUT); })
          .then(function () { return plain(o); });
      }
      // Keep a local copy always (fallback when cloud reads fail).
      var lp = enqueue('local:settings/main', function () { return local.put('settings', 'main', o); })
        .catch(function () {});
      if (mode === 'cloud') {
        return cloudSet('settings/main', o).then(function () { return plain(o); });
      }
      return lp.then(function () { return plain(o); });
    });
  }

  // Local items (parts, figures, scenes) that cloud (or the server account) lacks.
  function remoteIds(kind) {
    if (mode === 'server') {
      return serverList(kind).then(function (items) {
        var have = {};
        items.forEach(function (o) { if (o && o.id) have[o.id] = 1; });
        return have;
      });
    }
    return cloudListRaw(kind).then(function (snap) {
      var have = {};
      (snap.docs || []).forEach(function (d) { if (d.exists !== false) have[d.id] = 1; });
      return have;
    });
  }

  function pendingLocal() {
    return Promise.all(['parts', 'figures', 'scenes'].map(function (kind) {
      return Promise.all([localList(kind), remoteIds(kind)]).then(function (r) {
        var have = r[1];
        return r[0].filter(function (o) { return o && o.id && !have[o.id]; })
          .map(function (o) { return { kind: kind, item: o }; });
      });
    })).then(function (lists) { return [].concat.apply([], lists); });
  }

  function remoteMode() { return mode === 'cloud' || mode === 'server'; }

  function localCount() {
    return ready().then(function () {
      if (!remoteMode()) return 0;
      return pendingLocal().then(function (l) { return l.length; }, function (e) {
        console.warn('Store: localCount failed', e);
        return 0;
      });
    });
  }

  function dropLocal(kind, id) {
    return enqueue(kind + '/' + id, function () {
      return local.del(kind, id).then(function () { if (kind === 'parts') return local.del('blobs', id); });
    }).then(function () { if (kind === 'parts') revokeUrl(id); return true; });
  }

  function moveOneToServer(it) {
    var o = it.item;
    if (it.kind === 'parts') {
      if (!srv || !srv.uploads) return Promise.resolve(false);
      return localGetBlob(o.id).then(function (blob) {
        if (!blob) return false;
        return serverAddPart(o, o.id, blob).then(function () { return dropLocal('parts', o.id); });
      });
    }
    return enqueue(it.kind + '/' + o.id, function () { return api('PUT', serverPath(it.kind, o.id), plain(o), WRITE_TIMEOUT); })
      .then(function () { return dropLocal(it.kind, o.id); });
  }

  function moveOneToCloud(it) {
    var o = it.item;
    if (it.kind === 'parts') {
      return localGetBlob(o.id).then(function (blob) {
        if (!blob) return false;
        return cloudUpload(blob).then(function (res) {
          var part = plain(o);
          part.assetId = res.id;
          part.builtin = false;
          return cloudSet('parts/' + o.id, part).then(function () {
            return enqueue('parts/' + o.id, function () {
              return local.del('parts', o.id).then(function () { return local.del('blobs', o.id); });
            }).then(function () { revokeUrl(o.id); return true; });
          }, function (e) { cloudDeleteAsset(res.id); throw e; });
        });
      });
    }
    return cloudSet(it.kind + '/' + o.id, o).then(function () {
      return enqueue(it.kind + '/' + o.id, function () { return local.del(it.kind, o.id); })
        .then(function () { return true; });
    });
  }

  function moveLocalToCloud() {
    if (moveP) return moveP;
    moveP = ready().then(function () {
      if (!remoteMode()) return 0;
      var toServer = mode === 'server';
      return pendingLocal().then(function (items) {
        var moved = 0;
        // Parts first so moved figures never point at missing parts.
        items.sort(function (a, b) { return (a.kind === 'parts' ? 0 : 1) - (b.kind === 'parts' ? 0 : 1); });
        var chain = Promise.resolve();
        items.forEach(function (it) {
          chain = chain.then(function () {
            var p = toServer ? moveOneToServer(it) : moveOneToCloud(it);
            return p.then(function (ok) { if (ok) moved++; }, function (e) {
              console.warn('Store: move failed for', it.kind, it.item.id, e);
            });
          });
        });
        // Settings: copy local to the remote only when the remote has none.
        chain = chain.then(function () {
          return local.get('settings', 'main').then(function (ls) {
            if (!ls) return;
            if (toServer) {
              return api('GET', '/api/settings').then(function (j) {
                if (!j || !j.settings) return api('PUT', '/api/settings', normSettings(ls), WRITE_TIMEOUT);
              });
            }
            return cloudGet('settings/main').then(function (snap) {
              if (!snap.exists) return cloudSet('settings/main', normSettings(ls));
            });
          }).catch(function () {});
        });
        return chain.then(function () { return moved; });
      });
    });
    var p = moveP;
    p.then(function () { moveP = null; }, function () { moveP = null; });
    return p;
  }

  // ------------------------------------------------------------ account (website only)
  /** { mode: 'server'|'signin'|'guest'|'cloud'|'local', name, uploads } */
  function account() {
    if (mode === 'server' && srv) return { mode: 'server', name: srv.user.name, uploads: srv.uploads };
    if (site && mode !== 'cloud') return { mode: site, name: '', uploads: siteUploads, registration: siteRegistration };
    return { mode: mode, name: '', uploads: true };
  }
  function uploadsAllowed() { return mode !== 'server' || !srv || srv.uploads !== false; }
  function signIn(name, password) {
    return api('POST', '/api/login', { name: String(name || ''), password: String(password || '') }, 20000)
      .then(function (j) { setGuest(false); return j.user; });
  }
  function register(name, password, code) {
    return api('POST', '/api/register', { name: String(name || ''), password: String(password || ''), code: String(code || '') }, 20000)
      .then(function (j) { setGuest(false); return j.user; });
  }
  function signOut() {
    setGuest(false);
    if (mode !== 'server') { if (site) site = 'signin'; return Promise.resolve(true); }
    return api('POST', '/api/logout', {}, 8000).then(function () { return true; }, function () { return false; });
  }
  function deleteAccount(password) {
    if (mode !== 'server') return Promise.reject(new Error('not signed in'));
    return api('DELETE', '/api/me', { password: String(password || ''), confirm: 'delete' }, 20000).then(function () {
      setGuest(false);
      return local.del('settings', settingsCacheKey()).catch(function () {}).then(function () { return true; });
    });
  }
  function chooseGuest() { setGuest(true); if (site) site = 'guest'; }
  // Downloads are blocked in the Claude artifact sandbox (needs the "downloads" capability).
  function canExport() { return mode !== 'cloud' && !hasClaude(); }

  // ------------------------------------------------------------ export / import
  // Format: { format:'brickbattle-export', version:1, exportedAt, parts:[{...part, png:base64}], figures, scenes, settings }
  // Server export/import (Vercel): a function request or response is capped at 4.5 MB, so the
  // export comes without image bytes (each /api/img/<id> is fetched and inlined here: the file
  // format is unchanged), and an import is sent in chunks of at most ~3 MB.
  var CHUNK_BYTES = 3 * 1024 * 1024;
  function fetchPng(p) {
    return fetch('/api/img/' + encodeURIComponent(p.id) + '?v=' + encodeURIComponent(p.rev || ''), { credentials: 'same-origin' })
      .then(function (r) { if (!r.ok) throw new Error('img ' + r.status); return r.blob(); })
      .then(blobToB64);
  }
  function serverExport() {
    return api('GET', '/api/export', undefined, 120000).catch(function (e) {
      if (e && e.status === 413) {   // very large account: assemble from the list endpoints instead
        return Promise.all([serverList('parts'), serverList('figures'), serverList('scenes'), api('GET', '/api/settings')]).then(function (r) {
          return { format: 'brickbattle-export', version: 1, exportedAt: Date.now(), images: 'separate', parts: r[0], figures: r[1], scenes: r[2], settings: r[3] && r[3].settings || null };
        });
      }
      throw e;
    }).then(function (data) {
      if (!data || data.images !== 'separate') return data;
      var parts = Array.isArray(data.parts) ? data.parts : [];
      var out = [];
      var chain = Promise.resolve();
      parts.forEach(function (p) {
        chain = chain.then(function () {
          if (p.png) { out.push(p); return; }
          return fetchPng(p).then(function (b64) { var o = plain(p); o.png = b64; out.push(o); }, function () { /* missing image: skip */ });
        });
      });
      return chain.then(function () { var d = plain(data); delete d.images; d.parts = out; return d; });
    });
  }
  function serverImport(data) {
    var head = { format: data.format, version: data.version };
    var chunks = [], cur = null, curBytes = 0;
    function start() { cur = { format: head.format, version: head.version, parts: [], figures: [], scenes: [] }; curBytes = 200; chunks.push(cur); }
    start();
    if (data.settings && typeof data.settings === 'object') cur.settings = data.settings;
    ['parts', 'figures', 'scenes'].forEach(function (kind) {
      (Array.isArray(data[kind]) ? data[kind] : []).forEach(function (item) {
        var n = 0;
        try { n = JSON.stringify(item).length; } catch (e) { return; }
        if (curBytes + n > CHUNK_BYTES && curBytes > 200) start();
        cur[kind].push(item); curBytes += n + 1;
      });
    });
    var total = { ok: true, parts: 0, figures: 0, scenes: 0, settings: false, skipped: 0 };
    var chain = Promise.resolve();
    chunks.forEach(function (c) {
      chain = chain.then(function () {
        return api('POST', '/api/import', c, 120000).then(function (r) {
          total.parts += r.parts || 0; total.figures += r.figures || 0; total.scenes += r.scenes || 0;
          total.skipped += r.skipped || 0; total.settings = total.settings || !!r.settings;
        });
      });
    });
    return chain.then(function () { return total; });
  }

  function exportData() {
    return ready().then(function () {
      if (mode === 'server') return serverExport();
      if (mode === 'cloud') throw new Error('export: not available here');
      return Promise.all([localList('parts'), localList('figures'), localList('scenes'),
        local.get('settings', 'main').catch(function () { return null; })]).then(function (r) {
        return Promise.all(r[0].map(function (p) {
          return localGetBlob(p.id).then(function (blob) {
            if (!blob) return null;
            return blobToB64(blob).then(function (b64) { var o = plain(p); o.png = b64; return o; });
          }).catch(function () { return null; });
        })).then(function (parts) {
          return {
            format: 'brickbattle-export', version: 1, exportedAt: Date.now(),
            parts: parts.filter(Boolean), figures: r[1], scenes: r[2], settings: r[3] ? plain(r[3]) : null
          };
        });
      });
    });
  }

  var ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
  function isPngBlob(blob) {
    return blob.slice(0, 8).arrayBuffer().then(function (buf) {
      var b = new Uint8Array(buf), sig = [137, 80, 78, 71, 13, 10, 26, 10];
      for (var i = 0; i < 8; i++) if (b[i] !== sig[i]) return false;
      return true;
    });
  }
  function importData(data) {
    return ready().then(function () {
      if (!data || typeof data !== 'object' || data.format !== 'brickbattle-export' || data.version !== 1) {
        var e = new Error('import: not a Brick Battle file'); e.code = 'bad_file'; throw e;
      }
      if (mode === 'server') return serverImport(data);
      if (mode === 'cloud') throw new Error('import: not available here');
      var out = { ok: true, parts: 0, figures: 0, scenes: 0, settings: false, skipped: 0 };
      var arr = function (k) { return Array.isArray(data[k]) ? data[k] : []; };
      var chain = Promise.resolve();
      arr('parts').forEach(function (p) {
        chain = chain.then(function () {
          if (!p || typeof p !== 'object' || typeof p.id !== 'string' || !ID_RE.test(p.id) || typeof p.png !== 'string' || p.png.length > 4000000) { out.skipped++; return; }
          var blob;
          try { blob = b64ToBlob(p.png); } catch (e) { out.skipped++; return; }
          return isPngBlob(blob).then(function (ok) {
            if (!ok) { out.skipped++; return; }
            var part = { id: p.id, slot: str(p.slot, 20), name: str(p.name, 40), assetId: null,
              w: Math.round(Number(p.w) || 0), h: Math.round(Number(p.h) || 0), builtin: false, createdAt: Number(p.createdAt) || Date.now() };
            return blob.arrayBuffer().then(function (buf) {
              return enqueue('parts/' + p.id, function () {
                return local.put('blobs', p.id, { type: 'image/png', buf: buf }).then(function () { return local.put('parts', p.id, part); });
              });
            }).then(function () { revokeUrl(p.id); out.parts++; });
          });
        });
      });
      ['figures', 'scenes'].forEach(function (kind) {
        arr(kind).forEach(function (d) {
          chain = chain.then(function () {
            if (!d || typeof d !== 'object' || Array.isArray(d) || typeof d.id !== 'string' || !ID_RE.test(d.id)) { out.skipped++; return; }
            var o = plain(d);
            return enqueue(kind + '/' + o.id, function () { return local.put(kind, o.id, o); }).then(function () { out[kind]++; });
          });
        });
      });
      chain = chain.then(function () {
        if (!data.settings || typeof data.settings !== 'object') return;
        return local.get('settings', 'main').then(function (cur) {
          if (cur) return;
          return local.put('settings', 'main', normSettings(data.settings)).then(function () { out.settings = true; });
        });
      });
      return chain.then(function () { return out; });
    });
  }

  function onMode(cb) {
    if (typeof cb !== 'function') return function () {};
    listeners.push(cb);
    // If cloud arrived after init() answered "local" but before this
    // listener was registered, tell it now.
    if (mode === 'cloud' && reportedMode === 'local') {
      setTimeout(function () { try { cb(mode); } catch (e) { console.error(e); } }, 0);
    }
    return function () {
      var i = listeners.indexOf(cb);
      if (i >= 0) listeners.splice(i, 1);
    };
  }

  window.Store = {
    init: init,
    onMode: onMode,
    mode: function () { return mode; },
    listParts: listParts,
    addPart: addPart,
    updatePart: updatePart,
    deletePart: deletePart,
    partUrl: partUrl,
    listFigures: figuresApi.list,
    saveFigure: figuresApi.save,
    deleteFigure: figuresApi.del,
    listScenes: scenesApi.list,
    saveScene: scenesApi.save,
    deleteScene: scenesApi.del,
    getSettings: getSettings,
    saveSettings: saveSettings,
    localCount: localCount,
    moveLocalToCloud: moveLocalToCloud,
    // website (brickbattle-web) additions
    account: account,
    uploadsAllowed: uploadsAllowed,
    signIn: signIn,
    register: register,
    signOut: signOut,
    deleteAccount: deleteAccount,
    chooseGuest: chooseGuest,
    canExport: canExport,
    exportData: exportData,
    importData: importData
  };
})();
