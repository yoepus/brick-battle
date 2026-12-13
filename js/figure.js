/* Brick Battle - window.Figure (Agent B), people model v2 (SPEC_V2.md)
 * A figure is built from whole-body photo parts: body, head, hat, gear, itemL, itemR.
 * Rig: 200x300 box, origin top-left. Draw order back -> front: body, gear, head, hat, itemL, itemR.
 *
 * Placement is body-relative: each body photo is measured once (alpha channel) to find
 * its shoulder line and hand row, and head / hat / gear / items are anchored to those, so a
 * head sits on the neck whatever the photo's crop. Until a body is measured, defaults are used.
 * Per part: fit "contain" into its box -> flip -> rotate about the part centre -> scale about the
 * part centre -> translate dx,dy. The same layout() feeds Figure.render (DOM) and Figure.toCanvas.
 *
 * Built-ins: window.LIBRARY (the family's own cut-out photos) + six VehicleArt vehicles (v3).
 */
(function () {
  'use strict';

  var W = 200, H = 300;
  // Nominal rig (used when there is no body / before the body photo is measured)
  var RIG = {
    body: { x: 25, y: 92, w: 150, h: 203, floor: 295 },
    // fractions of the body's drawn rect
    shoulder: 0.14,   // default shoulder line (top of torso, where the neck meets it)
    hand: 0.50,       // default hand row
    handL: 0.07, handR: 0.93,
    headW: 0.56,      // head box = square of headW * body width, bottom on the shoulder line
    neck: 0.03,       // head overlaps down into the torso by this * body height
    hatW: 1.18, hatH: 0.78, hatSeat: 0.42,   // hat box relative to the head rect; bottom at head top + hatSeat * head h
    gearW: 0.7, gearH: 0.48, gearY: 0.22,   // gear box relative to body; centre at shoulder + gearY * body h
    itemW: 0.76, itemH: 0.32,                // item box relative to body width (low box: pistols come out shorter than rifles)
    grip: 0.2                                // item centre sits this * item width beyond the hand (towards the tip)
  };
  // Static boxes for reference / fallback highlight (SPEC_V2 numbers)
  var BOXES = {
    body:  { x: 25, y: 92, w: 150, h: 203 },
    head:  { x: 58, y: 22, w: 84,  h: 84 },
    hat:   { x: 48, y: 0,  w: 104, h: 62 },
    gear:  { x: 55, y: 100, w: 90, h: 90 },
    itemL: { x: -15, y: 138, w: 110, h: 80 },
    itemR: { x: 105, y: 138, w: 110, h: 80 }
  };
  var LAYERS = ['body', 'gear', 'head', 'hat', 'itemL', 'itemR'];
  var FIG_SLOTS = ['body', 'head', 'hat', 'gear', 'itemL', 'itemR'];
  var PART_SLOT = { body: 'body', head: 'head', hat: 'hat', gear: 'gear', itemL: 'item', itemR: 'item' };

  /* ---------- built-in art: only the three placeholder vehicles are drawn ---------- */
  var INK = '#1d1b2c';
  function svg(w, h, inner) {
    var s = '<svg xmlns="http://www.w3.org/2000/svg" width="' + w + '" height="' + h + '" viewBox="0 0 ' + w + ' ' + h + '">' +
      '<g stroke="' + INK + '" stroke-width="4" stroke-linejoin="round" stroke-linecap="round">' + inner + '</g></svg>';
    return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(s);
  }
  var OLD_VEHICLES = [
    // fallback flat drawings (only used if js/vehicles.js is missing)
    { id: 'b-vehicle-1', slot: 'vehicle', name: 'tank', w: 240, h: 130,
      url: svg(240, 130,
        '<path d="M70 52 L82 20 L150 20 L162 52 Z" fill="#7c9a4b"/>' +
        '<path d="M18 52 L222 52 L210 82 L30 82 Z" fill="#6b8a42"/>' +
        '<rect x="14" y="80" width="212" height="44" rx="22" fill="#3d3f4a"/>') },
    { id: 'b-vehicle-2', slot: 'vehicle', name: 'truck', w: 250, h: 130,
      url: svg(250, 130, '<rect x="8" y="14" width="146" height="74" rx="6" fill="#ffd23f"/><path d="M160 34 L208 34 L238 64 L238 96 L160 96 Z" fill="#e8423f"/>' +
        '<circle cx="50" cy="104" r="20" fill="#3d3f4a"/><circle cx="200" cy="104" r="20" fill="#3d3f4a"/>') },
    { id: 'b-vehicle-3', slot: 'vehicle', name: 'jeep', w: 210, h: 120,
      url: svg(210, 120, '<path d="M8 50 L196 50 L204 60 L204 86 L8 86 Z" fill="#2f9fd6"/>' +
        '<circle cx="50" cy="90" r="22" fill="#3d3f4a"/><circle cx="162" cy="90" r="22" fill="#3d3f4a"/>') }
  ];
  /* v3: six detailed vehicles drawn live in 3D by window.VehicleArt; the part's picture is a
   * three-quarter thumbnail. Ids b-vehicle-1..3 = tank, truck, jeep (saved scenes keep working). */
  var VEHICLES = [];
  try {
    var VA = window.VehicleArt;
    if (VA && VA.TYPES) {
      ['tank', 'truck', 'jeep', 'armour', 'heli', 'boat'].forEach(function (k) {
        var T = VA.TYPES[k], url = VA.thumb(k, 260, 170);
        if (url) VEHICLES.push({ id: T.id, slot: 'vehicle', name: T.name, w: 260, h: 170, url: url, vtype: k });
      });
    }
  } catch (e) { VEHICLES = []; }
  if (VEHICLES.length < 6) VEHICLES = OLD_VEHICLES;
  var LIB = [];
  try {
    (Array.isArray(window.LIBRARY) ? window.LIBRARY : []).forEach(function (p) {
      if (!p || typeof p.id !== 'string' || typeof p.src !== 'string') return;
      if (['body', 'head', 'hat', 'gear', 'item'].indexOf(p.slot) < 0) return;
      LIB.push({ id: p.id, slot: p.slot, name: String(p.name || p.slot), url: p.src, w: +p.w || 100, h: +p.h || 100, weapon: typeof p.weapon === 'string' ? p.weapon : undefined });
    });
  } catch (e) { LIB = []; }
  var BUILTINS = LIB.concat(VEHICLES);
  BUILTINS.forEach(function (p) { p.builtin = true; p.createdAt = 0; p.assetId = null; });
  function firstBuiltin(slot) {
    for (var i = 0; i < BUILTINS.length; i++) if (BUILTINS[i].slot === slot) return BUILTINS[i];
    return null;
  }

  /* ---------- urls ---------- */
  var urlCache = {};
  function urlOf(part) {
    if (!part) return '';
    if (part.url) return part.url;
    var key = part.id + '|' + (part.assetId || '');
    if (urlCache[key]) return urlCache[key];
    var u = '';
    try { if (window.Store && typeof window.Store.partUrl === 'function') u = window.Store.partUrl(part) || ''; } catch (e) { u = ''; }
    if (u) urlCache[key] = u;
    return u;
  }
  function clearUrlCache() { urlCache = {}; }

  /* ---------- images + body measuring ---------- */
  var imgCache = {};
  /** Figure.loadImage(url) -> Promise<HTMLImageElement|null> (cached, never rejects) */
  function loadImage(url) {
    if (!url) return Promise.resolve(null);
    if (imgCache[url]) return imgCache[url];
    var p = new Promise(function (resolve) {
      var im = new Image();
      im.decoding = 'async';
      im.onload = function () { resolve(im); };
      im.onerror = function () { delete imgCache[url]; resolve(null); };
      im.src = url;
    });
    imgCache[url] = p;
    return p;
  }
  var anchorCache = {};     // url -> anchors | 'pending'
  var anchorWait = {};      // url -> Promise
  function measureBody(im) {
    // rows of opaque pixels: shoulder = first row clearly wider than the neck; hand = widest row in the upper 70%
    var S = 96, iw = im.naturalWidth || im.width, ih = im.naturalHeight || im.height;
    var k = Math.min(1, S / Math.max(iw, ih)), cw = Math.max(1, Math.round(iw * k)), ch = Math.max(1, Math.round(ih * k));
    var c = document.createElement('canvas'); c.width = cw; c.height = ch;
    var x = c.getContext('2d'); x.drawImage(im, 0, 0, cw, ch);
    var d = x.getImageData(0, 0, cw, ch).data;
    var rows = [], maxW = 0, top = -1, bot = -1;
    for (var y = 0; y < ch; y++) {
      var l = -1, r = -1;
      for (var xx = 0; xx < cw; xx++) if (d[(y * cw + xx) * 4 + 3] > 120) { if (l < 0) l = xx; r = xx; }
      rows.push(l < 0 ? null : [l, r]);
      if (l >= 0) { if (top < 0) top = y; bot = y; var w = r - l + 1; if (w > maxW) maxW = w; }
    }
    if (top < 0) return null;
    var hgt = bot - top + 1, shoulder = top, hand = top, handW = 0;
    for (y = top; y <= bot; y++) { var rr = rows[y]; if (rr && rr[1] - rr[0] + 1 >= maxW * 0.38) { shoulder = y; break; } }
    for (y = top; y <= top + hgt * 0.7; y++) { var q = rows[y]; if (q && q[1] - q[0] + 1 > handW) { handW = q[1] - q[0] + 1; hand = y; } }
    var hr = rows[hand] || [0, cw - 1], sr = rows[shoulder] || [0, cw - 1];
    return {
      shoulder: clampN((shoulder - top) / hgt, 0, 0.4),
      hand: clampN((hand - top) / hgt - 0.02, 0.2, 0.7),
      handL: clampN((hr[0] + 0.07 * maxW) / cw, 0, 0.45),
      handR: clampN((hr[1] - 0.07 * maxW) / cw, 0.55, 1),
      neckX: clampN((sr[0] + sr[1]) / 2 / cw, 0.3, 0.7),
      topPad: top / ch, botPad: (ch - 1 - bot) / ch
    };
  }
  function clampN(v, a, b) { return v < a ? a : v > b ? b : v; }
  /** Promise of the anchors for a body part (null = use defaults). Never rejects. */
  function bodyAnchors(part) {
    var url = urlOf(part);
    if (!url) return Promise.resolve(null);
    if (anchorCache[url] && anchorCache[url] !== 'pending') return Promise.resolve(anchorCache[url]);
    if (anchorWait[url]) return anchorWait[url];
    anchorCache[url] = 'pending';
    anchorWait[url] = loadImage(url).then(function (im) {
      var a = null;
      try { a = im ? measureBody(im) : null; } catch (e) { a = null; }   // e.g. tainted canvas
      anchorCache[url] = a || 'none';
      return a;
    });
    return anchorWait[url];
  }
  function anchorsNow(part) {
    var a = anchorCache[urlOf(part)];
    return (a && a !== 'pending' && a !== 'none') ? a : null;
  }

  /* ---------- layout: one function for DOM and canvas ---------- */
  function fit(part, bw, bh) {
    var pw = +part.w || bw, ph = +part.h || bh;
    var s = Math.min(bw / pw, bh / ph);
    return { w: pw * s, h: ph * s };
  }
  function num(v, d) { v = +v; return isFinite(v) ? v : d; }
  /**
   * Figure.layout(fig, partsById) -> [{ layer, part, sl, cx, cy, w, h, flip, rot, scale, dx, dy }]
   * cx,cy,w,h = fitted rect (centre) before the slot's own transform; draw order back -> front.
   */
  function layout(fig, partsById) {
    var slots = (fig && fig.slots) || {};
    function get(k) {
      var sl = slots[k];
      if (!sl || !sl.partId) return null;
      var part = partsById && partsById[sl.partId];
      return part ? { part: part, sl: sl } : null;
    }
    var R = RIG, out = {};
    // body
    var bx = R.body.x, by = R.body.y, bw = R.body.w, bh = R.body.h, A = null;
    var body = get('body');
    if (body) {
      var f = fit(body.part, R.body.w, R.body.h);
      A = anchorsNow(body.part);
      bw = f.w; bh = f.h; bx = W / 2 - bw / 2; by = R.body.floor - bh;
      if (A) {   // ignore transparent margins of the photo
        by += A.botPad * bh;
      }
      out.body = { cx: bx + bw / 2, cy: by + bh / 2, w: bw, h: bh };
    }
    var a = A || { shoulder: R.shoulder, hand: R.hand, handL: R.handL, handR: R.handR, neckX: 0.5, topPad: 0, botPad: 0 };
    var innerTop = by + a.topPad * bh, innerH = bh * (1 - a.topPad - a.botPad);
    var shoulderY = innerTop + a.shoulder * innerH;
    var neckX = bx + a.neckX * bw;
    var refW = Math.min(bw, 150);
    // head: bottom on the shoulder line (slightly into the torso)
    var head = get('head'), hr = null;
    var hs = R.headW * refW;
    if (head) {
      var fh = fit(head.part, hs, hs);
      var hb = shoulderY + R.neck * innerH;
      hr = { cx: neckX, cy: hb - fh.h / 2, w: fh.w, h: fh.h };
      out.head = hr;
    }
    // hat: on top of the head (or where a head would be)
    var hat = get('hat');
    if (hat) {
      var hh = hr || { cx: neckX, cy: shoulderY - hs / 2, w: hs * 0.9, h: hs };
      var fhat = fit(hat.part, hh.w * R.hatW, hh.h * R.hatH);
      var hatBottom = (hh.cy - hh.h / 2) + R.hatSeat * hh.h;
      out.hat = { cx: hh.cx, cy: hatBottom - fhat.h / 2, w: fhat.w, h: fhat.h };
    }
    // gear: over the torso
    var gear = get('gear');
    if (gear) {
      var fg = fit(gear.part, refW * R.gearW, innerH * R.gearH);
      out.gear = { cx: neckX, cy: shoulderY + R.gearY * innerH, w: fg.w, h: fg.h };
    }
    // items: centred on the hands
    var handY = innerTop + a.hand * innerH;
    ['itemL', 'itemR'].forEach(function (k) {
      var it = get(k);
      if (!it) return;
      var fi = fit(it.part, refW * R.itemW, refW * R.itemH);
      var hx = bx + (k === 'itemL' ? a.handL : a.handR) * bw;
      out[k] = { cx: hx, cy: handY, w: fi.w, h: fi.h };
    });
    var list = [];
    LAYERS.forEach(function (k) {
      if (!out[k]) return;
      var g = get(k), sl = g.sl, o = out[k];
      var flip = !!sl.flip;
      if (k === 'itemL') flip = !flip;          // left item points outward by default
      var cx = o.cx;
      if (k === 'itemL' || k === 'itemR') cx += (flip ? -1 : 1) * R.grip * o.w;   // hold it by the grip
      list.push({
        layer: k, part: g.part, sl: sl, cx: cx, cy: o.cy, w: o.w, h: o.h,
        flip: flip, rot: num(sl.rot, 0), scale: (num(sl.scale, 1) > 0 ? num(sl.scale, 1) : 1),
        dx: num(sl.dx, 0), dy: num(sl.dy, 0)
      });
    });
    return list;
  }
  /** Rough on-rig rectangle of a slot (for builder highlight / hit test). */
  function slotRect(fig, partsById, slot) {
    var L = layout(fig, partsById);
    for (var i = 0; i < L.length; i++) {
      var p = L[i];
      if (p.layer !== slot) continue;
      var w = p.w * p.scale, h = p.h * p.scale;
      if (p.rot) { var r = Math.abs(p.rot * Math.PI / 180), c = Math.abs(Math.cos(r)), s = Math.abs(Math.sin(r)); var nw = w * c + h * s; h = w * s + h * c; w = nw; }
      return { x: p.cx + p.dx - w / 2, y: p.cy + p.dy - h / 2, w: w, h: h };
    }
    return BOXES[slot] || null;
  }
  function needAnchors(fig, partsById) {
    var sl = fig && fig.slots && fig.slots.body;
    var part = sl && sl.partId && partsById && partsById[sl.partId];
    if (!part || anchorsNow(part) || anchorCache[urlOf(part)] === 'none') return null;
    return bodyAnchors(part);
  }

  /* ---------- DOM render ---------- */
  function fill(inner, fig, partsById) {
    var keep = {};
    var z = 2;
    layout(fig, partsById).forEach(function (p) {
      z++;
      var url = urlOf(p.part);
      if (!url) return;
      var id = p.layer + '|' + p.part.id;
      var img = inner.querySelector('img[data-k="' + cssEsc(id) + '"]');
      if (!img) {
        img = document.createElement('img');
        img.setAttribute('data-k', id);
        img.setAttribute('data-layer', p.layer);
        img.alt = '';
        img.draggable = false;
        img.decoding = 'async';
        img.src = url;
        img.style.position = 'absolute';
        img.style.pointerEvents = 'none';
        img.style.userSelect = 'none';
        img.style.transformOrigin = '50% 50%';
        inner.appendChild(img);
      }
      keep[id] = true;
      img.style.left = (p.cx - p.w / 2) + 'px';
      img.style.top = (p.cy - p.h / 2) + 'px';
      img.style.width = p.w + 'px';
      img.style.height = p.h + 'px';
      img.style.zIndex = String(z);
      // CSS applies right to left: flip, rotate, scale, translate
      img.style.transform = 'translate(' + p.dx + 'px,' + p.dy + 'px) scale(' + p.scale + ') rotate(' + p.rot + 'deg)' + (p.flip ? ' scaleX(-1)' : '');
    });
    Array.prototype.slice.call(inner.querySelectorAll('img[data-k]')).forEach(function (img) {
      if (!keep[img.getAttribute('data-k')]) img.remove();
    });
    var wait = needAnchors(fig, partsById);
    if (wait) wait.then(function () { if (inner.isConnected || inner.parentNode) fill(inner, inner._fig || fig, inner._pmap || partsById); });
    inner._fig = fig; inner._pmap = partsById;
  }
  function cssEsc(s) { return String(s).replace(/["\\]/g, '\\$&'); }

  /** Figure.render(fig, partsById, {height, plate}) -> HTMLElement */
  function render(fig, partsById, opts) {
    opts = opts || {};
    var height = +opts.height || 150;
    var k = height / H;
    var wrap = document.createElement('div');
    wrap.className = 'figure';
    wrap.style.position = 'relative';
    wrap.style.width = (W * k) + 'px';
    wrap.style.height = height + 'px';
    var inner = document.createElement('div');
    inner.className = 'figure-rig';
    inner.style.position = 'absolute';
    inner.style.left = '0';
    inner.style.top = '0';
    inner.style.width = W + 'px';
    inner.style.height = H + 'px';
    inner.style.transformOrigin = '0 0';
    inner.style.transform = 'scale(' + k + ')';
    if (opts.plate !== false) {
      var plate = document.createElement('div');
      plate.className = 'figure-plate team-' + ((fig && fig.team) === 'red' ? 'red' : 'blue');
      plate.style.position = 'absolute';
      plate.style.left = '28px';
      plate.style.top = '284px';
      plate.style.width = '144px';
      plate.style.height = '16px';
      plate.style.zIndex = '1';
      inner.appendChild(plate);
    }
    wrap.appendChild(inner);
    fill(inner, fig, partsById);
    wrap._fig = { k: k };
    return wrap;
  }

  /** Re-apply a (changed) figure onto an element made by render(); reuses imgs. */
  function update(el, fig, partsById) {
    var inner = el && el.querySelector('.figure-rig');
    if (!inner) return;
    var plate = inner.querySelector('.figure-plate');
    if (plate) plate.className = 'figure-plate team-' + ((fig && fig.team) === 'red' ? 'red' : 'blue');
    fill(inner, fig, partsById);
  }

  /* ---------- canvas compose (battlefield sprites) ---------- */
  var PAD_X = 40, PAD_T = 40;   // rig units of room around the 200x300 box (items, hats, nudges)
  /**
   * Figure.toCanvas(fig, partsById, height, {plate}) -> Promise<HTMLCanvasElement>
   * `height` = pixel height of the 300-unit rig. Feet (bottom centre of the rig) are at
   * (canvas.anchorX, canvas.anchorY); canvas.rigH = rig height in px. Same layout() as render().
   */
  function toCanvas(fig, partsById, height, opts) {
    opts = opts || {};
    var k = (+height || 150) / H;
    var c = document.createElement('canvas');
    c.width = Math.max(1, Math.ceil((W + 2 * PAD_X) * k));
    c.height = Math.max(1, Math.ceil((H + PAD_T) * k));
    c.anchorX = (W / 2 + PAD_X) * k;
    c.anchorY = (H + PAD_T) * k;
    c.rigH = H * k;
    var pre = needAnchors(fig, partsById) || Promise.resolve();
    return pre.then(function () {
      var L = layout(fig, partsById);
      return Promise.all(L.map(function (p) { return loadImage(urlOf(p.part)); })).then(function (ims) {
        var ctx = c.getContext('2d');
        ctx.imageSmoothingEnabled = true;
        try { ctx.imageSmoothingQuality = 'high'; } catch (e) { /* ignore */ }
        ctx.setTransform(k, 0, 0, k, PAD_X * k, PAD_T * k);   // draw in rig units
        if (opts.plate !== false) {
          ctx.fillStyle = (fig && fig.team) === 'red' ? '#ff5a5f' : '#4a8cff';
          ctx.strokeStyle = INK; ctx.lineWidth = 3;
          roundRect(ctx, 29.5, 284.5, 141, 14, 6);
          ctx.fill(); ctx.stroke();
        }
        L.forEach(function (p, i) {
          var im = ims[i];
          if (!im) return;
          try {
            ctx.save();
            ctx.translate(p.cx + p.dx, p.cy + p.dy);
            ctx.scale(p.scale, p.scale);
            ctx.rotate(p.rot * Math.PI / 180);
            if (p.flip) ctx.scale(-1, 1);
            ctx.drawImage(im, -p.w / 2, -p.h / 2, p.w, p.h);
            ctx.restore();
          } catch (e) { ctx.restore(); }
        });
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        return c;
      });
    });
  }
  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y); ctx.lineTo(x + w - r, y); ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r); ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h); ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r); ctx.quadraticCurveTo(x, y, x + r, y); ctx.closePath();
  }
  /** A string that changes whenever the composed look of a figure would change. */
  function signature(fig, partsById) {
    var s = [(fig && fig.team) || ''];
    var slots = (fig && fig.slots) || {};
    FIG_SLOTS.forEach(function (k) {
      var sl = slots[k];
      if (!sl || !sl.partId) { s.push('-'); return; }
      var part = partsById && partsById[sl.partId];
      s.push([sl.partId, num(sl.dx, 0), num(sl.dy, 0), num(sl.scale, 1), num(sl.rot, 0), sl.flip ? 1 : 0,
        part ? (part.assetId || '') + (urlOf(part) ? '' : '!') : 'x'].join(':'));
    });
    return s.join('|');
  }

  function emptySlots() {
    return { body: null, head: null, hat: null, gear: null, itemL: null, itemR: null };
  }

  window.Figure = {
    W: W, H: H,
    RIG: RIG,
    BOXES: BOXES,
    SLOTS: FIG_SLOTS,
    PART_SLOT: PART_SLOT,
    BUILTINS: BUILTINS,
    firstBuiltin: firstBuiltin,
    render: render,
    update: update,
    layout: layout,
    slotRect: slotRect,
    bodyAnchors: bodyAnchors,
    toCanvas: toCanvas,
    loadImage: loadImage,
    signature: signature,
    urlOf: urlOf,
    clearUrlCache: clearUrlCache,
    emptySlots: emptySlots
  };
})();
