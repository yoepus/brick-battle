/* Brick Battle — window.Cutout (Agent A)
 * Photo -> cut-out part editor. Cutout.open({file, slot, readingLevel?}) resolves
 * { blob: PNG Blob, w, h } or null when cancelled.
 * Classic script, self-contained DOM + styles (class prefix co-).
 *
 * Automatic cut-out (tuned on real phone photos of small parts on paper):
 *  1. A small whole-photo raster gives a smooth paper model (grey closing +
 *     wide blur of L, median of a/b in Lab; grey opening on dark floors).
 *  2. "Strong" part pixels = clear colour difference, or much darker, or
 *     moderately darker at a sharp edge (shadows are soft, parts are crisp).
 *  3. The one large, central component not touching the photo border is the
 *     part; the editor crops (from the full-resolution photo) around it.
 *  4. Inside a padded box, two colour models seeded from strong / probable
 *     pixels relabel the uncertain band with an edge-aware smoothing step.
 *  5. Clean-up, hole filling ("Fill"), 1 px feather.
 */
(function () {
  'use strict';

  var EDIT_MAX = 1024;   // long side of the crop while editing
  var ANA_MAX = 560;     // long side of the crop for the automatic mask
  var OUT_MAX = 512;     // long side of the returned PNG
  var DEFAULT_TOL = 50;  // 0..100 ("Less" .. "More")
  var UNDO_MAX = 25;

  // ================================================================ styles
  var CSS = [
    '.co-root{position:fixed;inset:0;z-index:1000;display:grid;gap:8px;padding:8px;box-sizing:border-box;',
    ' background:#24346b;color:#1b1b1b;font-family:Lexend,"Trebuchet MS",system-ui,sans-serif;letter-spacing:.04em;',
    ' grid-template-columns:auto 1fr auto;grid-template-rows:auto 1fr auto;',
    ' grid-template-areas:"g1 g2 g3" "st st st" "g4 g5 g5";user-select:none;-webkit-user-select:none;touch-action:none}',
    '.co-root *{box-sizing:border-box}',
    '.co-g{display:flex;gap:8px;align-items:center}',
    '.co-g1{grid-area:g1}.co-g2{grid-area:g2;justify-content:center}.co-g3{grid-area:g3;justify-content:flex-end}',
    '.co-g4{grid-area:g4}.co-g5{grid-area:g5;justify-content:flex-end;flex-wrap:wrap}',
    '.co-stage{grid-area:st;position:relative;min-width:0;min-height:0;display:flex;align-items:center;justify-content:center;',
    ' background:#16224a;border-radius:18px;border:4px solid #0d1533;overflow:hidden}',
    '.co-canvas{display:block;touch-action:none;border-radius:6px;box-shadow:0 0 0 3px #fff;',
    ' background-color:#fff;background-image:linear-gradient(45deg,#cfd6e6 25%,transparent 25%,transparent 75%,#cfd6e6 75%),',
    ' linear-gradient(45deg,#cfd6e6 25%,transparent 25%,transparent 75%,#cfd6e6 75%);',
    ' background-size:24px 24px;background-position:0 0,12px 12px}',
    '.co-canvas.co-brush{cursor:none}',
    '.co-ring{position:absolute;pointer-events:none;border:3px solid #fff;border-radius:50%;',
    ' box-shadow:0 0 0 2px #000, inset 0 0 0 2px #000;display:none;transform:translate(-50%,-50%)}',
    '.co-ring.co-erase{border-color:#ff5a5a}.co-ring.co-paint{border-color:#4fd16b}',
    '.co-btn{min-width:64px;min-height:60px;padding:4px 10px;border-radius:16px;border:4px solid #0d1533;',
    ' background:#fff;color:#1b1b1b;font:inherit;font-weight:700;font-size:14px;letter-spacing:.06em;cursor:pointer;',
    ' display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;',
    ' box-shadow:0 4px 0 #0d1533;touch-action:manipulation;-webkit-tap-highlight-color:transparent}',
    '.co-btn:active{transform:translateY(3px);box-shadow:0 1px 0 #0d1533}',
    '.co-btn:focus-visible{outline:4px solid #ffd23f;outline-offset:2px}',
    '.co-btn svg{width:28px;height:28px;flex:none}',
    '.co-btn[disabled]{opacity:.4;cursor:default}',
    '.co-btn.co-on{background:#ffd23f}',
    '.co-done{background:#4fd16b;min-width:84px}.co-back{background:#ff8a8a}',
    '.co-words-off .co-w{display:none}',
    '.co-slider{display:flex;align-items:center;gap:6px;background:#fff;border:4px solid #0d1533;border-radius:16px;',
    ' padding:2px 10px;min-height:60px}',
    '.co-slider .co-lab{display:flex;flex-direction:column;align-items:center;font-weight:700;font-size:12px}',
    '.co-slider .co-lab svg{width:24px;height:24px}',
    '.co-range{-webkit-appearance:none;appearance:none;width:150px;height:44px;background:transparent;margin:0;touch-action:none}',
    '.co-range::-webkit-slider-runnable-track{height:12px;border-radius:6px;background:#0d1533}',
    '.co-range::-moz-range-track{height:12px;border-radius:6px;background:#0d1533}',
    '.co-range::-webkit-slider-thumb{-webkit-appearance:none;width:38px;height:38px;margin-top:-13px;border-radius:50%;',
    ' background:#ffd23f;border:4px solid #0d1533}',
    '.co-range::-moz-range-thumb{width:30px;height:30px;border-radius:50%;background:#ffd23f;border:4px solid #0d1533}',
    '.co-busy{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;pointer-events:none}',
    '.co-busy i{width:46px;height:30px;background:#ffd23f;border:4px solid #0d1533;border-radius:6px;',
    ' animation:co-bounce .6s ease-in-out infinite alternate}',
    '@keyframes co-bounce{from{transform:translateY(-16px)}to{transform:translateY(10px)}}',
    '.co-shake{animation:co-shake .45s}',
    '@keyframes co-shake{0%,100%{transform:translateX(0)}20%{transform:translateX(-10px)}40%{transform:translateX(10px)}',
    ' 60%{transform:translateX(-8px)}80%{transform:translateX(8px)}}',
    '.co-broken{color:#fff;display:flex;flex-direction:column;align-items:center;gap:8px}',
    '.co-broken svg{width:96px;height:96px}',
    '@media (orientation:landscape) and (max-height:520px){',
    ' .co-root{grid-template-columns:auto 1fr auto;grid-template-rows:auto 1fr auto;',
    '  grid-template-areas:"g1 st g3" "g2 st g4" "g2 g5 g4";padding:6px;gap:6px}',
    ' .co-g2,.co-g4{flex-direction:column;justify-content:flex-start}',
    ' .co-g1,.co-g3{justify-content:center}',
    ' .co-g5{justify-content:center;flex-wrap:nowrap}',
    ' .co-btn{min-height:56px;min-width:60px;padding:2px 6px;font-size:12px}',
    ' .co-btn svg{width:24px;height:24px}',
    ' .co-slider{min-height:50px;padding:0 6px}',
    ' .co-range{width:110px}',
    '}',
    '@media (max-width:560px) and (orientation:portrait){',
    ' .co-root{grid-template-areas:"g1 g2 g3" "st st st" "g4 g4 g4" "g5 g5 g5";grid-template-rows:auto 1fr auto auto}',
    ' .co-g4{justify-content:center}.co-g5{justify-content:center}',
    ' .co-btn{min-width:56px;padding:2px 6px}',
    ' .co-range{width:96px}',
    '}',
    '@media (prefers-reduced-motion:reduce){.co-busy i,.co-shake{animation:none}}'
  ].join('\n');

  // ================================================================ icons
  var SV = '<svg viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">';
  var ICONS = {
    back: SV + '<path d="M8 8l16 16M24 8L8 24"/></svg>',
    done: SV + '<path d="M6 17l7 7L26 9" stroke-width="4"/></svg>',
    undo: SV + '<path d="M11 7L5 13l6 6"/><path d="M5 13h13a8 8 0 010 16h-5"/></svg>',
    turn: SV + '<path d="M25 16a9 9 0 11-3-6.7"/><path d="M23 3v7h-7"/></svg>',
    flip: SV + '<path d="M16 3v26" stroke-dasharray="3 3"/><path d="M12 8L4 24h8zM20 8l8 16h-8z"/></svg>',
    erase: SV + '<path d="M18 5l9 9-12 12H8l-4-4z"/><path d="M11 12l9 9"/><path d="M15 26h12"/></svg>',
    paint: SV + '<path d="M21 4l7 7-11 11-7-7z"/><path d="M10 15c-4 0-6 3-6 6 0 2-1 4-2 5 5 1 11-1 11-6"/></svg>',
    less: '<svg viewBox="0 0 32 32" aria-hidden="true"><path d="M16 11l1.6 3.4L21 16l-3.4 1.6L16 21l-1.6-3.4L11 16l3.4-1.6z" fill="#ffb000" stroke="#0d1533" stroke-width="1.5"/></svg>',
    more: '<svg viewBox="0 0 32 32" aria-hidden="true"><path d="M16 2l3.5 9.5L29 16l-9.5 3.5L16 30l-3.5-10.5L3 16l9.5-4.5z" fill="#ffb000" stroke="#0d1533" stroke-width="2"/></svg>',
    small: '<svg viewBox="0 0 32 32" aria-hidden="true"><circle cx="16" cy="16" r="4" fill="#0d1533"/></svg>',
    big: '<svg viewBox="0 0 32 32" aria-hidden="true"><circle cx="16" cy="16" r="12" fill="#0d1533"/></svg>',
    straight: SV + '<path d="M16 3v26"/><path d="M9 7l14 18" stroke-dasharray="2 4"/><path d="M10 29h12"/></svg>',
    fill: SV + '<circle cx="16" cy="16" r="12"/><circle cx="16" cy="16" r="6" fill="currentColor"/></svg>',
    broken: SV + '<rect x="4" y="6" width="24" height="20" rx="3"/><path d="M4 20l7-7 5 5 3-3 9 9"/><path d="M20 4l-4 9 5 3-3 12" stroke="#ff5a5a"/></svg>'
  };

  function injectStyles() {
    if (document.getElementById('co-styles')) return;
    var st = document.createElement('style');
    st.id = 'co-styles';
    st.textContent = CSS;
    document.head.appendChild(st);
  }

  function say(word) {
    try { if (window.Speech && typeof window.Speech.say === 'function') window.Speech.say(word); } catch (e) {}
  }

  function el(tag, cls, parent) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (parent) parent.appendChild(e);
    return e;
  }

  function button(parent, icon, word, cls) {
    var b = el('button', 'co-btn' + (cls ? ' ' + cls : ''), parent);
    b.type = 'button';
    b.innerHTML = ICONS[icon]; // static, our own markup
    var w = el('span', 'co-w', b);
    w.textContent = word;
    b.setAttribute('aria-label', word);
    b.title = word;
    return b;
  }

  // ================================================================ loading
  function loadBitmap(file) {
    function viaImg() {
      return new Promise(function (resolve, reject) {
        var url = URL.createObjectURL(file);
        var img = new Image();
        img.onload = function () { resolve({ src: img, w: img.naturalWidth, h: img.naturalHeight, url: url }); };
        img.onerror = function () { URL.revokeObjectURL(url); reject(new Error('decode failed')); };
        img.src = url;
      });
    }
    if (typeof createImageBitmap !== 'function') return viaImg();
    return createImageBitmap(file, { imageOrientation: 'from-image' })
      .catch(function () { return createImageBitmap(file); })
      .then(function (bm) { return { src: bm, w: bm.width, h: bm.height }; })
      .catch(viaImg);
  }

  function releaseBitmap(b) {
    try { if (b.src && typeof b.src.close === 'function') b.src.close(); } catch (e) {}
    if (b.url) { try { URL.revokeObjectURL(b.url); } catch (e) {} }
  }

  // Draw region (sx,sy,sw,sh) of the source scaled so long side <= maxSide.
  function rasterize(bm, sx, sy, sw, sh, maxSide) {
    var s = Math.min(1, maxSide / Math.max(sw, sh));
    var w = Math.max(1, Math.round(sw * s)), h = Math.max(1, Math.round(sh * s));
    var c = document.createElement('canvas');
    c.width = w; c.height = h;
    var g = c.getContext('2d', { willReadFrequently: true });
    g.imageSmoothingEnabled = true;
    g.imageSmoothingQuality = 'high';
    g.drawImage(bm.src, sx, sy, sw, sh, 0, 0, w, h);
    var d = g.getImageData(0, 0, w, h);
    return { w: w, h: h, data: d.data };
  }

  // ================================================================ image maths
  // All hot loops work on typed arrays. Thresholds follow an offline
  // reference pipeline that was tuned on a 1400 px (long side) frame, with
  // Lab in OpenCV's 8-bit scale (L 0..255); `z` is "pixels per reference
  // pixel" so every size and edge threshold scales with the working raster.
  var REF_LONG = 1400;
  var LIN = new Float32Array(256);
  (function () {
    for (var i = 0; i < 256; i++) {
      var c = i / 255;
      LIN[i] = c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
    }
  })();

  function toLab(d, N, L, A, B) {
    var cbrt = Math.cbrt;
    for (var i = 0, p = 0; i < N; i++, p += 4) {
      var r = LIN[d[p]], g = LIN[d[p + 1]], b = LIN[d[p + 2]];
      var x = (0.412453 * r + 0.357580 * g + 0.180423 * b) * 1.052128;
      var y = 0.212671 * r + 0.715160 * g + 0.072169 * b;
      var z = (0.019334 * r + 0.119193 * g + 0.950227 * b) * 0.918481;
      var fx = x > 0.008856 ? cbrt(x) : 7.787 * x + 0.137931;
      var fy = y > 0.008856 ? cbrt(y) : 7.787 * y + 0.137931;
      var fz = z > 0.008856 ? cbrt(z) : 7.787 * z + 0.137931;
      L[i] = y > 0.008856 ? (116 * fy - 16) * 2.55 : 903.3 * y * 2.55;
      A[i] = 500 * (fx - fy);
      B[i] = 200 * (fy - fz);
    }
  }

  // Separable Gaussian: exact kernel for small sigma, 3 box passes otherwise.
  function gauss(src, W, H, sigma, out) {
    out = out || new Float32Array(W * H);
    if (sigma < 0.3) { out.set(src); return out; }
    var tmp = new Float32Array(W * H), x, y, j, row, acc;
    if (sigma <= 2.5) {
      var r = Math.ceil(sigma * 3), k = new Float32Array(2 * r + 1), s = 0;
      for (j = -r; j <= r; j++) { k[j + r] = Math.exp(-j * j / (2 * sigma * sigma)); s += k[j + r]; }
      for (j = 0; j < k.length; j++) k[j] /= s;
      for (y = 0; y < H; y++) {
        row = y * W;
        for (x = 0; x < W; x++) {
          acc = 0;
          if (x >= r && x < W - r) { for (j = -r; j <= r; j++) acc += k[j + r] * src[row + x + j]; }
          else { for (j = -r; j <= r; j++) { var xx = x + j; xx = xx < 0 ? 0 : xx >= W ? W - 1 : xx; acc += k[j + r] * src[row + xx]; } }
          tmp[row + x] = acc;
        }
      }
      for (y = 0; y < H; y++) {
        row = y * W;
        var inner = y >= r && y < H - r;
        for (x = 0; x < W; x++) {
          acc = 0;
          if (inner) { for (j = -r; j <= r; j++) acc += k[j + r] * tmp[row + j * W + x]; }
          else { for (j = -r; j <= r; j++) { var yy = y + j; yy = yy < 0 ? 0 : yy >= H ? H - 1 : yy; acc += k[j + r] * tmp[yy * W + x]; } }
          out[row + x] = acc;
        }
      }
      return out;
    }
    // three box blurs approximating the Gaussian
    var n = 3, wI = Math.sqrt(12 * sigma * sigma / n + 1), wl = Math.floor(wI);
    if (wl % 2 === 0) wl--;
    var m = Math.round((12 * sigma * sigma - n * wl * wl - 4 * n * wl - 3 * n) / (-4 * wl - 4));
    var a = src, b2 = out;
    for (var pass = 0; pass < 3; pass++) {
      var rad = ((pass < m ? wl : wl + 2) - 1) >> 1;
      boxH(a, tmp, W, H, rad); boxV(tmp, b2, W, H, rad);
      a = b2;
    }
    return out;
  }
  function boxH(s, d, W, H, r) {
    var inv = 1 / (2 * r + 1);
    for (var y = 0; y < H; y++) {
      var row = y * W, first = s[row], last = s[row + W - 1], acc = r * first, x;
      for (x = 0; x < r; x++) acc += s[row + (x < W ? x : W - 1)];
      for (x = 0; x < W; x++) {
        var ai = x + r; acc += ai < W ? s[row + ai] : last;
        d[row + x] = acc * inv;
        var ri = x - r; acc -= ri >= 0 ? s[row + ri] : first;
      }
    }
  }
  function boxV(s, d, W, H, r) {
    var inv = 1 / (2 * r + 1);
    for (var x = 0; x < W; x++) {
      var first = s[x], last = s[(H - 1) * W + x], acc = r * first, y;
      for (y = 0; y < r; y++) acc += s[(y < H ? y : H - 1) * W + x];
      for (y = 0; y < H; y++) {
        var ai = y + r; acc += ai < H ? s[ai * W + x] : last;
        d[y * W + x] = acc * inv;
        var ri = y - r; acc -= ri >= 0 ? s[ri * W + x] : first;
      }
    }
  }

  // Binary square morphology (window 2r+1), separable running counts.
  // Erosion ignores pixels outside the image (no erosion from the border).
  function morph(src, W, H, r, dil, out) {
    out = out || new Uint8Array(W * H);
    if (r <= 0) { out.set(src); return out; }
    var tmp = new Uint8Array(W * H), x, y, row, cnt, n, lo, hi;
    for (y = 0; y < H; y++) {
      row = y * W; cnt = 0;
      for (x = 0; x <= r && x < W; x++) cnt += src[row + x];
      for (x = 0; x < W; x++) {
        lo = x - r; hi = x + r;
        n = (hi < W ? hi : W - 1) - (lo > 0 ? lo : 0) + 1;
        tmp[row + x] = dil ? (cnt > 0 ? 1 : 0) : (cnt === n ? 1 : 0);
        if (hi + 1 < W) cnt += src[row + hi + 1];
        if (lo >= 0) cnt -= src[row + lo];
      }
    }
    for (x = 0; x < W; x++) {
      cnt = 0;
      for (y = 0; y <= r && y < H; y++) cnt += tmp[y * W + x];
      for (y = 0; y < H; y++) {
        lo = y - r; hi = y + r;
        n = (hi < H ? hi : H - 1) - (lo > 0 ? lo : 0) + 1;
        out[y * W + x] = dil ? (cnt > 0 ? 1 : 0) : (cnt === n ? 1 : 0);
        if (hi + 1 < H) cnt += tmp[(hi + 1) * W + x];
        if (lo >= 0) cnt -= tmp[lo * W + x];
      }
    }
    return out;
  }
  function mOpen(m, W, H, r) { return morph(morph(m, W, H, r, false), W, H, r, true); }
  function mClose(m, W, H, r) { return morph(morph(m, W, H, r, true), W, H, r, false); }

  // 4-connected labelling of mask==val inside box [x0,x1]x[y0,y1].
  function label(mask, W, H, val, x0, y0, x1, y1) {
    if (x0 === undefined) { x0 = 0; y0 = 0; x1 = W - 1; y1 = H - 1; }
    var lab = new Int32Array(W * H), q = new Int32Array((x1 - x0 + 1) * (y1 - y0 + 1));
    var st = { n: 0, area: [0], bx0: [0], by0: [0], bx1: [0], by1: [0], sx: [0], sy: [0] };
    for (var y = y0; y <= y1; y++) {
      for (var x = x0; x <= x1; x++) {
        var i = y * W + x;
        if (mask[i] !== val || lab[i]) continue;
        var id = ++st.n, qh = 0, qt = 0, area = 0, ax0 = x, ay0 = y, ax1 = x, ay1 = y, sx = 0, sy = 0;
        lab[i] = id; q[qt++] = i;
        while (qh < qt) {
          var p = q[qh++], py = (p / W) | 0, px = p - py * W, nb;
          area++; sx += px; sy += py;
          if (px < ax0) ax0 = px; if (px > ax1) ax1 = px; if (py < ay0) ay0 = py; if (py > ay1) ay1 = py;
          if (px > x0) { nb = p - 1; if (mask[nb] === val && !lab[nb]) { lab[nb] = id; q[qt++] = nb; } }
          if (px < x1) { nb = p + 1; if (mask[nb] === val && !lab[nb]) { lab[nb] = id; q[qt++] = nb; } }
          if (py > y0) { nb = p - W; if (mask[nb] === val && !lab[nb]) { lab[nb] = id; q[qt++] = nb; } }
          if (py < y1) { nb = p + W; if (mask[nb] === val && !lab[nb]) { lab[nb] = id; q[qt++] = nb; } }
        }
        st.area.push(area); st.bx0.push(ax0); st.by0.push(ay0); st.bx1.push(ax1); st.by1.push(ay1);
        st.sx.push(sx); st.sy.push(sy);
      }
    }
    st.lab = lab;
    return st;
  }

  // ---- small-grid helpers for the background model
  function gridMinMax(g, gw, gh, r, isMax) {
    var tmp = new Float32Array(g.length), out = new Float32Array(g.length), x, y, j, v, b;
    for (y = 0; y < gh; y++) for (x = 0; x < gw; x++) {
      b = isMax ? -1e9 : 1e9;
      for (j = -r; j <= r; j++) { var xx = x + j; if (xx < 0 || xx >= gw) continue; v = g[y * gw + xx]; if (isMax ? v > b : v < b) b = v; }
      tmp[y * gw + x] = b;
    }
    for (y = 0; y < gh; y++) for (x = 0; x < gw; x++) {
      b = isMax ? -1e9 : 1e9;
      for (j = -r; j <= r; j++) { var yy = y + j; if (yy < 0 || yy >= gh) continue; v = tmp[yy * gw + x]; if (isMax ? v > b : v < b) b = v; }
      out[y * gw + x] = b;
    }
    return out;
  }
  // Median filter on the grid counting only cells flagged as paper (`ok`);
  // windows without paper fall back to the median of all paper cells.
  function gridMedian(g, gw, gh, r, ok) {
    var out = new Float32Array(g.length), hist = new Int32Array(256), q = new Uint8Array(g.length), i, x, y, j, k;
    var all = new Int32Array(256), nAll = 0;
    for (i = 0; i < g.length; i++) {
      var v = Math.round(g[i] + 128); q[i] = v < 0 ? 0 : v > 255 ? 255 : v;
      if (ok[i]) { all[q[i]]++; nAll++; }
    }
    var gmed = 0;
    if (nAll) { var c0 = 0; for (k = 0; k < 256; k++) { c0 += all[k]; if (c0 > nAll >> 1) break; } gmed = k; }
    else {
      var cs = [];
      for (i = 0; i < g.length; i++) cs.push(q[i]);
      gmed = median(cs);
    }
    for (y = 0; y < gh; y++) {
      hist.fill(0);
      var cnt = 0, ya = Math.max(0, y - r), yb = Math.min(gh - 1, y + r);
      for (j = ya; j <= yb; j++) for (k = 0; k <= r && k < gw; k++) { i = j * gw + k; if (ok[i]) { hist[q[i]]++; cnt++; } }
      for (x = 0; x < gw; x++) {
        if (x > 0) {
          var xo = x - r - 1, xn = x + r;
          for (j = ya; j <= yb; j++) {
            if (xo >= 0) { i = j * gw + xo; if (ok[i]) { hist[q[i]]--; cnt--; } }
            if (xn < gw) { i = j * gw + xn; if (ok[i]) { hist[q[i]]++; cnt++; } }
          }
        }
        if (!cnt) { out[y * gw + x] = gmed - 128; continue; }
        var c = 0, half = cnt >> 1;
        for (k = 0; k < 256; k++) { c += hist[k]; if (c > half) break; }
        out[y * gw + x] = k - 128;
      }
    }
    return out;
  }

  // Background ("paper") model from a whole-photo raster `fr` ({w,h,data}).
  // Light paper: grey closing removes dark parts, then a wide blur.
  // Dark floor (carpet): grey opening removes bright parts instead.
  function bgModel(fr) {
    var W = fr.w, H = fr.h, N = W * H;
    var L = new Float32Array(N), A = new Float32Array(N), B = new Float32Array(N);
    toLab(fr.data, N, L, A, B);
    var z = Math.max(W, H) / REF_LONG;
    // dark border?
    var band = Math.max(2, Math.round(20 * z)), samp = [], x, y, i;
    var stp = Math.max(1, Math.round(Math.sqrt((2 * (W + H) * band) / 4000)));
    for (y = 0; y < H; y += stp) for (x = 0; x < W; x += stp) {
      if (y < band || y >= H - band || x < band || x >= W - band) samp.push(L[y * W + x]);
    }
    var dark = median(samp) < 110;
    var cell = Math.max(1, Math.round(8 * z));
    var gw = Math.max(1, Math.floor(W / cell)), gh = Math.max(1, Math.floor(H / cell));
    var gL = new Float32Array(gw * gh), gA = new Float32Array(gw * gh), gB = new Float32Array(gw * gh);
    var sx = W / gw, sy = H / gh;
    for (var gy = 0; gy < gh; gy++) {
      var ya = Math.floor(gy * sy), yb = Math.min(H, Math.floor((gy + 1) * sy));
      for (var gx = 0; gx < gw; gx++) {
        var xa = Math.floor(gx * sx), xb = Math.min(W, Math.floor((gx + 1) * sx)), sl = 0, sa = 0, sb = 0, c = 0;
        for (y = ya; y < yb; y++) for (x = xa; x < xb; x++) { i = y * W + x; sl += L[i]; sa += A[i]; sb += B[i]; c++; }
        c = c || 1;
        gL[gy * gw + gx] = sl / c; gA[gy * gw + gx] = sa / c; gB[gy * gw + gx] = sb / c;
      }
    }
    var minRef = Math.min(W, H) / z;
    var k = Math.max(31, Math.floor(minRef / 3) | 1), ks = (k >> 3) | 1, r = ks >> 1;
    var m1 = gridMinMax(gL, gw, gh, r, !dark), m2 = gridMinMax(m1, gw, gh, r, dark);
    var bL = gauss(m2, gw, gh, ks / 2);
    // a/b of the paper: median over cells whose lightness matches the paper.
    var ok = new Uint8Array(gw * gh);
    for (i = 0; i < ok.length; i++) ok[i] = Math.abs(gL[i] - bL[i]) < 12 ? 1 : 0;
    var bA = gridMedian(gA, gw, gh, r, ok), bB = gridMedian(gB, gw, gh, r, ok);
    return { gw: gw, gh: gh, fw: W, fh: H, gL: bL, gA: bA, gB: bB, dark: dark };
  }

  function median(arr) {
    var a = Float32Array.from(arr).sort();
    if (!a.length) return 0;
    return a[a.length >> 1];
  }

  // Features of a raster `im` ({w,h,data}) whose pixel (x,y) sits at frame
  // coordinate (fx0 + (x+.5)*fpp, fy0 + (y+.5)*fpp) of the bgModel frame.
  // z = raster pixels per reference pixel.
  function features(im, model, fx0, fy0, fpp, z, noPairs) {
    var W = im.w, H = im.h, N = W * H, d = im.data, i, x, y;
    var L = new Float32Array(N), A = new Float32Array(N), B = new Float32Array(N);
    toLab(d, N, L, A, B);
    var dL = new Float32Array(N), dC = new Float32Array(N);
    var gw = model.gw, gh = model.gh, cx = gw / model.fw, cy = gh / model.fh, dark = model.dark;
    var gL = model.gL, gA = model.gA, gB = model.gB;
    for (y = 0; y < H; y++) {
      var gy = (fy0 + (y + 0.5) * fpp) * cy - 0.5;
      if (gy < 0) gy = 0; if (gy > gh - 1) gy = gh - 1;
      var y0 = Math.floor(gy), y1 = y0 + 1 < gh ? y0 + 1 : y0, ty = gy - y0;
      for (x = 0; x < W; x++) {
        var gx = (fx0 + (x + 0.5) * fpp) * cx - 0.5;
        if (gx < 0) gx = 0; if (gx > gw - 1) gx = gw - 1;
        var x0 = Math.floor(gx), x1 = x0 + 1 < gw ? x0 + 1 : x0, tx = gx - x0;
        var a = y0 * gw + x0, b = y0 * gw + x1, c = y1 * gw + x0, e = y1 * gw + x1;
        var w00 = (1 - tx) * (1 - ty), w01 = tx * (1 - ty), w10 = (1 - tx) * ty, w11 = tx * ty;
        var bl = gL[a] * w00 + gL[b] * w01 + gL[c] * w10 + gL[e] * w11;
        var ba = gA[a] * w00 + gA[b] * w01 + gA[c] * w10 + gA[e] * w11;
        var bb = gB[a] * w00 + gB[b] * w01 + gB[c] * w10 + gB[e] * w11;
        i = y * W + x;
        dL[i] = dark ? L[i] - bl : bl - L[i];
        var da = A[i] - ba, db = B[i] - bb;
        dC[i] = Math.sqrt(da * da + db * db);
      }
    }
    // Edge strength: |Laplacian| of a lightly blurred grey image, blurred again.
    var g = L; // reuse buffer
    for (i = 0, x = 0; i < N; i++, x += 4) g[i] = 0.299 * d[x] + 0.587 * d[x + 1] + 0.114 * d[x + 2];
    var g1 = gauss(g, W, H, 1.2 * z, A);
    var lap = B, zz = z * z;
    for (y = 0; y < H; y++) {
      var row = y * W, up = (y > 0 ? y - 1 : 1) * W, dn = (y < H - 1 ? y + 1 : H - 2) * W;
      for (x = 0; x < W; x++) {
        var xl = x > 0 ? x - 1 : 1, xr = x < W - 1 ? x + 1 : W - 2;
        var v = g1[row + xl] + g1[row + xr] + g1[up + x] + g1[dn + x] - 4 * g1[row + x];
        lap[row + x] = (v < 0 ? -v : v) * zz;
      }
    }
    var edge = gauss(lap, W, H, 3 * z);
    if (noPairs) return { W: W, H: H, N: N, z: z, dark: dark, dL: dL, dC: dC, edge: edge };
    // Pair weights for the smoothing step (contrast-sensitive, GrabCut style).
    var wE = new Float32Array(N), wS = new Float32Array(N), bin = new Uint16Array(N), sum = 0, cnt = 0;
    for (y = 0; y < H; y++) {
      for (x = 0; x < W; x++) {
        i = y * W + x; var p = i * 4;
        bin[i] = ((d[p] >> 4) << 8) | ((d[p + 1] >> 4) << 4) | (d[p + 2] >> 4);
        if (x < W - 1) { var r1 = d[p] - d[p + 4], g2 = d[p + 1] - d[p + 5], b1 = d[p + 2] - d[p + 6]; wE[i] = r1 * r1 + g2 * g2 + b1 * b1; sum += wE[i]; cnt++; }
        if (y < H - 1) { var q4 = p + W * 4, r2 = d[p] - d[q4], g3 = d[p + 1] - d[q4 + 1], b2 = d[p + 2] - d[q4 + 2]; wS[i] = r2 * r2 + g3 * g3 + b2 * b2; sum += wS[i]; cnt++; }
      }
    }
    var beta = 1 / (2 * Math.max(1, sum / Math.max(1, cnt)));
    for (i = 0; i < N; i++) { wE[i] = Math.exp(-beta * wE[i]); wS[i] = Math.exp(-beta * wS[i]); }
    for (y = 0; y < H; y++) wE[y * W + W - 1] = 0;
    for (x = 0; x < W; x++) wS[(H - 1) * W + x] = 0;
    return { W: W, H: H, N: N, z: z, dark: dark, dL: dL, dC: dC, edge: edge, wE: wE, wS: wS, bin: bin };
  }

  // Tolerance slider (0..100, default 50) -> threshold multiplier t (0.5..2).
  function tolToT(tol) { return Math.pow(2, (tol - 50) / 50); }

  function strongProb(f, t) {
    var N = f.N, dL = f.dL, dC = f.dC, edge = f.edge, strong = new Uint8Array(N), prob = new Uint8Array(N), i;
    if (f.dark) {
      var s1 = 70 * t, p1 = 35 * t;
      for (i = 0; i < N; i++) { var v = dL[i]; strong[i] = v > s1 ? 1 : 0; prob[i] = v > p1 ? 1 : 0; }
      strong = mOpen(strong, f.W, f.H, Math.max(1, Math.round(2 * f.z)));
    } else {
      var c1 = 14 * t, l1 = 70 * t, l2 = 28 * t, c2 = 7 * t, l3 = 14 * t, eT = OPT.edgeT * t;
      for (i = 0; i < N; i++) {
        var l = dL[i], c = dC[i];
        strong[i] = (c > c1 || l > l1 || (l > l2 && edge[i] > eT)) ? 1 : 0;
        prob[i] = (c > c2 || l > l3) ? 1 : 0;
      }
      strong = mOpen(strong, f.W, f.H, Math.max(1, Math.round(f.z)));
    }
    return { strong: strong, prob: prob };
  }

  // The one part: a large, central component not touching the photo border
  // (or, with a hint mask, the component that overlaps the hint most).
  function pickComponent(f, strong, hint, edgeFlags, prob, fillR) {
    var W = f.W, H = f.H, z = f.z;
    var closed = mClose(strong, W, H, Math.max(1, Math.round(12 * z)));
    var st = label(closed, W, H, 1);
    var best = 0, bs = -1, minA = 150 * z * z, k, i;
    var ov = null;
    if (hint) {
      ov = new Float64Array(st.n + 1);
      for (i = 0; i < f.N; i++) if (hint[i] && st.lab[i]) ov[st.lab[i]]++;
    }
    for (k = 1; k <= st.n; k++) {
      var a = st.area[k];
      if (a < minA) continue;
      var touch = 0, m = Math.max(2, Math.round(2 * z));
      // only real photo borders count (edgeFlags: which sides of this raster are photo borders)
      if (st.bx0[k] <= m && edgeFlags[0]) touch = 1;
      if (st.by0[k] <= m && edgeFlags[1]) touch = 1;
      if (st.bx1[k] >= W - 1 - m && edgeFlags[2]) touch = 1;
      if (st.by1[k] >= H - 1 - m && edgeFlags[3]) touch = 1;
      var cx = st.sx[k] / a, cy = st.sy[k] / a;
      var dd = Math.sqrt(Math.pow((cx - W / 2) / W, 2) + Math.pow((cy - H / 2) / H, 2));
      var sc = a * (touch ? 0.15 : 1) * (1.2 - dd);
      if (ov) sc = ov[k] * 1e6 + sc;
      if (sc > bs) { bs = sc; best = k; }
    }
    if (!best) return null;
    // Also take big pieces close to the chosen one (legs split from a torso
    // by a pale belt, a gun barrel split by a highlight).
    var take = new Uint8Array(st.n + 1), bx0 = st.bx0[best], by0 = st.by0[best], bx1 = st.bx1[best], by1 = st.by1[best];
    take[best] = 1;
    var gap = (OPT.mergeGap || 0) * z, ba = st.area[best];
    for (k = 1; k <= st.n; k++) {
      if (k === best || st.area[k] < (OPT.mergeFrac || 1) * ba || st.area[k] < minA) continue;
      if (st.bx0[k] > st.bx1[best] + gap || st.bx1[k] < st.bx0[best] - gap || st.by0[k] > st.by1[best] + gap || st.by1[k] < st.by0[best] - gap) continue;
      var m2 = Math.max(2, Math.round(2 * z));
      if ((st.bx0[k] <= m2 && edgeFlags[0]) || (st.by0[k] <= m2 && edgeFlags[1]) || (st.bx1[k] >= W - 1 - m2 && edgeFlags[2]) || (st.by1[k] >= H - 1 - m2 && edgeFlags[3])) continue;
      take[k] = 1;
      if (st.bx0[k] < bx0) bx0 = st.bx0[k]; if (st.by0[k] < by0) by0 = st.by0[k];
      if (st.bx1[k] > bx1) bx1 = st.bx1[k]; if (st.by1[k] > by1) by1 = st.by1[k];
    }
    var mask = new Uint8Array(f.N), lab = st.lab;
    for (i = 0; i < f.N; i++) mask[i] = take[lab[i]];
    fillHoles(mask, W, H, bx0, by0, bx1, by1, Infinity);
    // Fill mode: pixels a wide closing would add are "maybe part" (gaps in a
    // pale outline) - the colour models decide, they don't start as part.
    var extra = null;
    if (fillR) {
      var cl = mClose(mask, W, H, Math.round(fillR * z));
      fillHoles(cl, W, H, bx0, by0, bx1, by1, Infinity);
      extra = new Uint8Array(f.N);
      for (i = 0; i < f.N; i++) if (cl[i] && !mask[i] && prob[i]) extra[i] = 1;
    }
    return { mask: mask, extra: extra, x0: bx0, y0: by0, x1: bx1, y1: by1, area: st.area[best] };
  }

  // Fill background regions of `m` inside the box that do not reach the box
  // edge and are smaller than maxArea.
  function fillHoles(m, W, H, x0, y0, x1, y1, maxArea) {
    var bg = label(m, W, H, 0, x0, y0, x1, y1), k, x, y, i;
    var fl = new Uint8Array(bg.n + 1), any = 0;
    for (k = 1; k <= bg.n; k++) {
      if (bg.bx0[k] <= x0 || bg.by0[k] <= y0 || bg.bx1[k] >= x1 || bg.by1[k] >= y1) continue;
      if (bg.area[k] < maxArea) { fl[k] = 1; any = 1; }
    }
    if (!any) return m;
    for (y = y0; y <= y1; y++) for (x = x0; x <= x1; x++) {
      i = y * W + x; if (!m[i] && fl[bg.lab[i]]) m[i] = 1;
    }
    return m;
  }

  // Seeded two-colour-model relabelling of the uncertain band with an
  // edge-aware mean-field smoothing step (a light GrabCut stand-in).
  function refine(f, sp, comp, opt) {
    var W = f.W, H = f.H, N = f.N, z = f.z;
    var bw = comp.x1 - comp.x0 + 1, bh = comp.y1 - comp.y0 + 1;
    var pad = Math.round(0.12 * Math.max(bw, bh) + 12 * z);
    var rx0 = Math.max(1, comp.x0 - pad), ry0 = Math.max(1, comp.y0 - pad);
    var rx1 = Math.min(W - 2, comp.x1 + pad), ry1 = Math.min(H - 2, comp.y1 + pad);
    var strong = sp.strong, prob = sp.prob, cm = comp.mask;
    var ex = comp.extra;
    if (ex) { cm = cm.slice(); for (var e0 = 0; e0 < N; e0++) if (ex[e0]) cm[e0] = 1; }
    var near = morph(cm, W, H, Math.max(1, Math.round(opt.nearR * z)), true);
    var st = new Uint8Array(N), i, x, y;
    for (i = 0; i < N; i++) st[i] = strong[i] & cm[i];
    var core = morph(st, W, H, Math.max(1, Math.round(3 * z)), false);
    var q = new Float32Array(N), band = [], pri = new Float32Array(N), prior = opt.prior;
    for (y = ry0; y <= ry1; y++) {
      for (x = rx0; x <= rx1; x++) {
        i = y * W + x;
        if (core[i]) { q[i] = 1; continue; }
        if (!(prob[i] && near[i])) { q[i] = 0; continue; }
        if (ex && ex[i]) { q[i] = opt.exQ; pri[i] = 0; }
        else {
          q[i] = (st[i] || (opt.interior && cm[i])) ? 1 : 0;
          pri[i] = st[i] ? prior : cm[i] ? opt.inPrior : -prior;
        }
        band.push(i);
      }
    }
    var bandA = Int32Array.from(band), nb = bandA.length;
    var gamma = opt.gamma, bin = f.bin, wE = f.wE, wS = f.wS;
    var hF = new Float32Array(4096), hB = new Float32Array(4096), U = new Float32Array(4096);
    for (var it = 0; it < opt.iters; it++) {
      hF.fill(0); hB.fill(0);
      var sF = 0, sB = 0;
      for (y = ry0; y <= ry1; y++) for (x = rx0; x <= rx1; x++) {
        i = y * W + x; var qv = q[i];
        if (qv === 0.5) continue; // undecided: no vote yet
        if (qv > 0.5) { hF[bin[i]]++; sF++; } else { hB[bin[i]]++; sB++; }
      }
      var nF = 1 / (sF + 4096 * 0.5), nB = 1 / (sB + 4096 * 0.5);
      for (var k = 0; k < 4096; k++) {
        var u = Math.log((hF[k] + 0.5) * nF) - Math.log((hB[k] + 0.5) * nB);
        U[k] = u > 5 ? 5 : u < -5 ? -5 : u;
      }
      for (var inner = 0; inner < opt.inner; inner++) {
        for (var j = 0; j < nb; j++) {
          i = bandA[j];
          var s = U[bin[i]] + pri[i] + gamma * (
            wE[i - 1] * (2 * q[i - 1] - 1) + wE[i] * (2 * q[i + 1] - 1) +
            wS[i - W] * (2 * q[i - W] - 1) + wS[i] * (2 * q[i + W] - 1));
          q[i] = 1 / (1 + Math.exp(-s));
        }
      }
    }
    var fg = new Uint8Array(N);
    for (y = ry0; y <= ry1; y++) for (x = rx0; x <= rx1; x++) { i = y * W + x; fg[i] = q[i] > 0.5 ? 1 : 0; }
    return { fg: fg, x0: rx0, y0: ry0, x1: rx1, y1: ry1 };
  }

  // Clean-up: open, keep big pieces, optional closing, fill holes.
  function finishMask(f, rf, fill) {
    var W = f.W, H = f.H, N = f.N, z = f.z, i, k;
    var fg = mOpen(rf.fg, W, H, Math.max(1, Math.round(z)));
    var st = label(fg, W, H, 1, rf.x0, rf.y0, rf.x1, rf.y1), big = 0;
    for (k = 1; k <= st.n; k++) if (st.area[k] > big) big = st.area[k];
    var keep = new Uint8Array(st.n + 1);
    for (k = 1; k <= st.n; k++) keep[k] = st.area[k] >= 0.03 * big ? 1 : 0;
    var out = new Uint8Array(N);
    for (i = 0; i < N; i++) out[i] = st.lab[i] && keep[st.lab[i]] ? 1 : 0;
    if (fill) out = mClose(out, W, H, Math.max(1, Math.round(5 * z)));
    var bg = label(out, W, H, 0, rf.x0, rf.y0, rf.x1, rf.y1), small = 80 * z * z;
    var fillLab = new Uint8Array(bg.n + 1);
    for (k = 1; k <= bg.n; k++) {
      if (bg.bx0[k] <= rf.x0 || bg.by0[k] <= rf.y0 || bg.bx1[k] >= rf.x1 || bg.by1[k] >= rf.y1) continue;
      if (fill || bg.area[k] < small) fillLab[k] = 1;
    }
    for (var y = rf.y0; y <= rf.y1; y++) for (var x = rf.x0; x <= rf.x1; x++) {
      i = y * W + x; if (!out[i] && fillLab[bg.lab[i]]) out[i] = 1;
    }
    return out;
  }

  // Feather 1px: [1 2 1] x [1 2 1] blur of the binary mask.
  function feather(m, W, H, A) {
    A = A || new Uint8Array(W * H);
    var tmp = new Uint16Array(W * H), x, y, i;
    for (y = 0; y < H; y++) {
      var row = y * W;
      for (x = 0; x < W; x++) {
        i = row + x;
        tmp[i] = (x > 0 ? m[i - 1] : m[i]) + 2 * m[i] + (x < W - 1 ? m[i + 1] : m[i]);
      }
    }
    for (y = 0; y < H; y++) {
      var r0 = y * W, up = (y > 0 ? y - 1 : y) * W, dn = (y < H - 1 ? y + 1 : y) * W;
      for (x = 0; x < W; x++) {
        var s = tmp[up + x] + 2 * tmp[r0 + x] + tmp[dn + x]; // 0..16
        A[r0 + x] = s >= 16 ? 255 : (s * 255 / 16) | 0;
      }
    }
    return A;
  }

  // Bilinear resize of an 8-bit mask (sw x sh) to (dw x dh).
  function resizeAlpha(a, sw, sh, dw, dh, out) {
    out = out || new Uint8Array(dw * dh);
    if (sw === dw && sh === dh) { out.set(a); return out; }
    var kx = sw / dw, ky = sh / dh, x, y;
    var xi = new Int32Array(dw), xf = new Float32Array(dw);
    for (x = 0; x < dw; x++) {
      var fx = (x + 0.5) * kx - 0.5; if (fx < 0) fx = 0; if (fx > sw - 1) fx = sw - 1;
      xi[x] = Math.min(sw - 2 < 0 ? 0 : sw - 2, Math.floor(fx)); xf[x] = fx - xi[x];
    }
    var x1o = sw > 1 ? 1 : 0;
    for (y = 0; y < dh; y++) {
      var fy = (y + 0.5) * ky - 0.5; if (fy < 0) fy = 0; if (fy > sh - 1) fy = sh - 1;
      var y0 = Math.min(sh - 2 < 0 ? 0 : sh - 2, Math.floor(fy)), ty = fy - y0, r0 = y0 * sw, r1 = (sh > 1 ? y0 + 1 : y0) * sw;
      var row = y * dw;
      for (x = 0; x < dw; x++) {
        var i0 = xi[x], t = xf[x];
        var top = a[r0 + i0] + (a[r0 + i0 + x1o] - a[r0 + i0]) * t;
        var bot = a[r1 + i0] + (a[r1 + i0 + x1o] - a[r1 + i0]) * t;
        out[row + x] = (top + (bot - top) * ty + 0.5) | 0;
      }
    }
    return out;
  }

  // Tuned on 75 real photos against an offline OpenCV/GrabCut reference.
  var OPT = {
    gamma: 2, prior: 1.2, inPrior: 0, iters: 3, inner: 3, interior: true, // refinement
    mergeGap: 30, mergeFrac: 0.08,   // join big nearby pieces (reference px, share of the main piece)
    fillClose: 35, exQ: 0.5,         // Fill: closing radius (reference px); closed-in pixels start undecided
    nearR: 7, edgeT: 2.2, locT: 1, t: 1
  };

  // Full automatic mask for a feature set: returns Uint8 alpha (0..255).
  function autoAlpha(f, tol, fill, hint, edgeFlags, out) {
    var t = tolToT(tol);
    var sp = strongProb(f, t);
    var comp = pickComponent(f, sp.strong, hint, edgeFlags || [1, 1, 1, 1], sp.prob, fill ? OPT.fillClose : 0);
    if (!comp) { var e = out || new Uint8Array(f.N); e.fill(0); return { alpha: e, comp: null }; }
    OPT.t = t;
    var rf = refine(f, sp, comp, OPT);
    var m = finishMask(f, rf, fill);
    return { alpha: feather(m, f.W, f.H, out), comp: comp, mask: m };
  }

  function bbox(alpha, W, H, thr) {
    var x0 = W, y0 = H, x1 = -1, y1 = -1;
    for (var y = 0; y < H; y++) {
      var r = y * W;
      for (var x = 0; x < W; x++) {
        if (alpha[r + x] > thr) {
          if (x < x0) x0 = x; if (x > x1) x1 = x;
          if (y < y0) y0 = y; if (y > y1) y1 = y;
        }
      }
    }
    return x1 < 0 ? null : { x0: x0, y0: y0, x1: x1, y1: y1 };
  }

  // Principal axis of the opaque area: angle (radians, x right / y down)
  // of the long axis and how elongated the shape is.
  function principal(alpha, W, H) {
    var n = 0, sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0, step = Math.max(1, Math.round(Math.sqrt(W * H / 200000)));
    for (var y = 0; y < H; y += step) {
      var r = y * W;
      for (var x = 0; x < W; x += step) {
        if (alpha[r + x] > 127) { n++; sx += x; sy += y; sxx += x * x; syy += y * y; sxy += x * y; }
      }
    }
    if (n < 20) return null;
    var mx = sx / n, my = sy / n;
    var a = sxx / n - mx * mx, b = sxy / n - mx * my, c = syy / n - my * my;
    var tr = a + c, det = a * c - b * b, disc = Math.sqrt(Math.max(0, tr * tr / 4 - det));
    var l1 = tr / 2 + disc, l2 = Math.max(1e-6, tr / 2 - disc);
    return { theta: 0.5 * Math.atan2(2 * b, a - c), elong: Math.sqrt(l1 / l2) };
  }

  // ================================================================ pipeline
  var FRAME_MAX = 800;   // whole-photo raster for finding the part

  function slotFill(slot) { return !/^item/.test(String(slot || '')); }
  // Which way the main axis should point: 'up' (bodies, heads) or 'level'.
  function slotAxis(slot) {
    slot = String(slot || '');
    if (/^item/.test(slot) || slot === 'vehicle' || slot === 'hat') return 'level';
    return 'up';
  }
  function slotAutoStraight(slot) { slot = String(slot || ''); return slot === 'body' || /^item/.test(slot); }

  // Find the part on a small whole-photo raster; return the crop rectangle
  // (in bitmap pixels) to edit at full detail, plus the hint mask.
  function locate(frame, bmW, bmH) {
    var model = bgModel(frame);
    var zA = Math.max(frame.w, frame.h) / REF_LONG;
    var fA = features(frame, model, 0, 0, 1, zA, true);
    var spA = strongProb(fA, OPT.locT);
    var comp = pickComponent(fA, spA.strong, null, [1, 1, 1, 1]);
    var k = bmW / frame.w;
    if (!comp) return { model: model, crop: { x: 0, y: 0, w: bmW, h: bmH }, comp: null, k: k };
    var bw = comp.x1 - comp.x0 + 1, bh = comp.y1 - comp.y0 + 1;
    var pad = Math.max(0.22 * Math.max(bw, bh) + 24 * zA, 0.1 * Math.min(frame.w, frame.h));
    var x0 = Math.max(0, comp.x0 - pad), y0 = Math.max(0, comp.y0 - pad);
    var x1 = Math.min(frame.w, comp.x1 + 1 + pad), y1 = Math.min(frame.h, comp.y1 + 1 + pad);
    var c = { x: Math.floor(x0 * k), y: Math.floor(y0 * k), w: 0, h: 0 };
    c.w = Math.min(bmW - c.x, Math.ceil(x1 * k) - c.x); c.h = Math.min(bmH - c.y, Math.ceil(y1 * k) - c.y);
    if (c.w < 16 || c.h < 16) c = { x: 0, y: 0, w: bmW, h: bmH };
    return { model: model, crop: c, comp: comp, k: k };
  }

  // Analyse the crop raster `s`: features + hint from the located component.
  function analyseCrop(s, loc, bmW, bmH) {
    var c = loc.crop, kOrig = c.w / s.w;                 // bitmap px per crop px
    var fpp = kOrig / loc.k;                             // frame px per crop px
    var z = (1 / kOrig) * Math.max(bmW, bmH) / REF_LONG; // crop px per reference px
    var f = features(s, loc.model, c.x / loc.k, c.y / loc.k, fpp, z);
    var hint = null;
    if (loc.comp) {
      hint = new Uint8Array(f.N);
      var fw = loc.model.fw, cm = loc.comp.mask;
      for (var y = 0; y < s.h; y++) {
        var fy = Math.floor(c.y / loc.k + (y + 0.5) * fpp);
        if (fy < 0 || fy >= loc.model.fh) continue;
        for (var x = 0; x < s.w; x++) {
          var fx = Math.floor(c.x / loc.k + (x + 0.5) * fpp);
          if (fx >= 0 && fx < fw && cm[fy * fw + fx]) hint[y * s.w + x] = 1;
        }
      }
    }
    var tol = 2;
    f.hint = hint;
    f.edgeFlags = [c.x <= tol ? 1 : 0, c.y <= tol ? 1 : 0, c.x + c.w >= bmW - tol ? 1 : 0, c.y + c.h >= bmH - tol ? 1 : 0];
    return f;
  }

  // Crop rectangle widened on every side the component touches (unless that
  // side is already the photo border); null when nothing needs widening.
  function widenCrop(comp, f, c, bmW, bmH) {
    if (!comp) return null;
    var m = Math.max(3, Math.round(0.02 * Math.max(f.W, f.H))), x0 = c.x, y0 = c.y, x1 = c.x + c.w, y1 = c.y + c.h, gx = c.w * 0.5, gy = c.h * 0.5;
    if (comp.x0 <= m && x0 > 0) x0 = Math.max(0, x0 - gx);
    if (comp.y0 <= m && y0 > 0) y0 = Math.max(0, y0 - gy);
    if (comp.x1 >= f.W - 1 - m && x1 < bmW) x1 = Math.min(bmW, x1 + gx);
    if (comp.y1 >= f.H - 1 - m && y1 < bmH) y1 = Math.min(bmH, y1 + gy);
    if (x0 === c.x && y0 === c.y && x1 === c.x + c.w && y1 === c.y + c.h) return null;
    x0 = Math.floor(x0); y0 = Math.floor(y0);
    return { x: x0, y: y0, w: Math.ceil(x1) - x0, h: Math.ceil(y1) - y0 };
  }

  // Compatibility helpers (used by older perf scripts): analyse a raster as
  // a whole photo; autoMask(an, tol) -> {alpha}.
  function analyse(data, W, H) {
    var im = { w: W, h: H, data: data };
    var loc = locate(im, W, H);
    loc.crop = { x: 0, y: 0, w: W, h: H };
    return analyseCrop(im, loc, W, H);
  }
  function autoMask(an, tol, out) {
    return autoAlpha(an, tol, true, an.hint, an.edgeFlags, out);
  }

  // ================================================================ editor
  var chain = Promise.resolve();

  function open(opts) {
    var p = chain.then(function () { return run(opts || {}); });
    chain = p.then(function () {}, function () {});
    return p;
  }

  function run(opts) {
    injectStyles();
    return new Promise(function (resolve) {
      var file = opts.file, slot = opts.slot;
      var root = el('div', 'co-root');
      root.setAttribute('role', 'dialog');
      root.setAttribute('aria-modal', 'true');
      root.tabIndex = -1;

      var g1 = el('div', 'co-g co-g1', root);
      var g2 = el('div', 'co-g co-g2', root);
      var g3 = el('div', 'co-g co-g3', root);
      var stage = el('div', 'co-stage', root);
      var g4 = el('div', 'co-g co-g4', root);
      var g5 = el('div', 'co-g co-g5', root);

      var bBack = button(g1, 'back', 'Back', 'co-back');
      var bUndo = button(g2, 'undo', 'Undo');
      var bTurn = button(g2, 'turn', 'Turn');
      var bFlip = button(g2, 'flip', 'Flip');
      var bStraight = button(g2, 'straight', 'Straight');
      var bDone = button(g3, 'done', 'Done', 'co-done');
      var bErase = button(g4, 'erase', 'Erase');
      var bPaint = button(g4, 'paint', 'Paint');
      var bFill = button(g4, 'fill', 'Fill');

      function slider(parent, iconA, wordA, iconB, wordB, min, max, val, label) {
        var wrap = el('div', 'co-slider', parent);
        var la = el('span', 'co-lab', wrap); la.innerHTML = ICONS[iconA];
        var wa = el('span', 'co-w', la); wa.textContent = wordA;
        var r = el('input', 'co-range', wrap);
        r.type = 'range'; r.min = String(min); r.max = String(max); r.value = String(val);
        r.setAttribute('aria-label', label);
        var lb = el('span', 'co-lab', wrap); lb.innerHTML = ICONS[iconB];
        var wb = el('span', 'co-w', lb); wb.textContent = wordB;
        return r;
      }
      var sSize = slider(g5, 'small', 'Size', 'big', 'Size', 10, 120, 44, 'Size');
      var sTol = slider(g5, 'less', 'Less', 'more', 'More', 0, 100, DEFAULT_TOL, 'More or less');
      sSize.previousSibling.querySelector('.co-w').textContent = '';

      var canvas = el('canvas', 'co-canvas', stage);
      var ring = el('div', 'co-ring', stage);
      var busy = el('div', 'co-busy', stage); el('i', '', busy);

      document.body.appendChild(root);
      try { root.focus({ preventScroll: true }); } catch (e) { root.focus(); }

      if (opts.readingLevel === 1) root.classList.add('co-words-off');
      else if (opts.readingLevel === undefined && window.Store && typeof window.Store.getSettings === 'function') {
        try {
          window.Store.getSettings().then(function (s) {
            if (s && s.readingLevel === 1) root.classList.add('co-words-off');
          }, function () {});
        } catch (e) {}
      }

      var ctx = canvas.getContext('2d');
      var srcCv = document.createElement('canvas'), sctx = srcCv.getContext('2d');
      var W = 0, H = 0, DW = 0, DH = 0, src = null, feats = null, auto = null, edits = null, img = null;
      var tol = DEFAULT_TOL, tool = null, undo = [], finished = false, fill = slotFill(slot);
      var view = { rot: 0, flip: false };
      var tolStart = null, tolTimer = 0, dirtyAll = false, raf = 0, cropInfo = null, info = {};

      function setFillUI() {
        bFill.classList.toggle('co-on', fill);
        bFill.setAttribute('aria-pressed', String(fill));
      }
      setFillUI();

      function setControls(on) {
        [bUndo, bTurn, bFlip, bStraight, bFill, bDone, bErase, bPaint].forEach(function (b) { b.disabled = !on; });
        sSize.disabled = sTol.disabled = !on;
        if (on) bUndo.disabled = undo.length === 0;
      }
      setControls(false);

      function finish(result) {
        if (finished) return;
        finished = true;
        window.removeEventListener('resize', fit);
        document.removeEventListener('keydown', onKey, true);
        if (ro) { try { ro.disconnect(); } catch (e) {} }
        if (raf) cancelAnimationFrame(raf);
        clearTimeout(tolTimer);
        if (root.parentNode) root.parentNode.removeChild(root);
        resolve(result);
      }

      // ---------------------------------------------------------- layout
      function fit() {
        if (!DW) return;
        var r = stage.getBoundingClientRect();
        var aw = Math.max(40, r.width - 24), ah = Math.max(40, r.height - 24);
        var s = Math.min(aw / DW, ah / DH);
        canvas.style.width = Math.round(DW * s) + 'px';
        canvas.style.height = Math.round(DH * s) + 'px';
      }
      var ro = null;
      try { ro = new ResizeObserver(fit); ro.observe(stage); } catch (e) { ro = null; }
      window.addEventListener('resize', fit);

      function relayout() {
        var c = Math.abs(Math.cos(view.rot)), s = Math.abs(Math.sin(view.rot));
        if (c < 1e-9) c = 0; if (s < 1e-9) s = 0;
        DW = Math.max(1, Math.round(W * c + H * s));
        DH = Math.max(1, Math.round(W * s + H * c));
        canvas.width = DW; canvas.height = DH;
        fit();
        renderAll();
      }

      // ---------------------------------------------------------- render
      function compose(x0, y0, x1, y1) {
        var d = img.data, ghost = tool === 'paint';
        for (var y = y0; y <= y1; y++) {
          var i = y * W + x0, e = y * W + x1;
          for (; i <= e; i++) {
            var ed = edits[i];
            var a = ed === 1 ? 0 : ed === 2 ? 255 : auto[i];
            if (ghost && a < 60) a = 60;
            d[i * 4 + 3] = a;
          }
        }
      }
      var dirty = null;
      function markDirty(x0, y0, x1, y1) {
        if (!dirty) dirty = { x0: x0, y0: y0, x1: x1, y1: y1 };
        else {
          if (x0 < dirty.x0) dirty.x0 = x0; if (y0 < dirty.y0) dirty.y0 = y0;
          if (x1 > dirty.x1) dirty.x1 = x1; if (y1 > dirty.y1) dirty.y1 = y1;
        }
        schedule();
      }
      function renderAll() { dirtyAll = true; schedule(); }
      function schedule() { if (!raf) raf = requestAnimationFrame(draw); }
      function draw() {
        raf = 0;
        if (!img) return;
        if (dirtyAll) {
          compose(0, 0, W - 1, H - 1);
          sctx.putImageData(img, 0, 0);
        } else if (dirty) {
          compose(dirty.x0, dirty.y0, dirty.x1, dirty.y1);
          sctx.putImageData(img, 0, 0, dirty.x0, dirty.y0, dirty.x1 - dirty.x0 + 1, dirty.y1 - dirty.y0 + 1);
        }
        dirtyAll = false; dirty = null;
        paintView(ctx, srcCv, DW, DH);
      }
      function paintView(c2, source, dw, dh) {
        c2.setTransform(1, 0, 0, 1, 0, 0);
        c2.clearRect(0, 0, dw, dh);
        c2.imageSmoothingEnabled = true;
        try { c2.imageSmoothingQuality = 'high'; } catch (e) {}
        c2.translate(dw / 2, dh / 2);
        c2.rotate(view.rot);
        c2.scale(view.flip ? -1 : 1, 1);
        c2.drawImage(source, -W / 2, -H / 2);
        c2.setTransform(1, 0, 0, 1, 0, 0);
      }

      // ---------------------------------------------------------- undo
      function pushUndo(entry) {
        undo.push(entry);
        if (undo.length > UNDO_MAX) undo.shift();
        bUndo.disabled = false;
      }
      function doUndo() {
        var u = undo.pop();
        if (!u) return;
        if (u.type === 'edit') { edits = u.edits; renderAll(); }
        else if (u.type === 'tol') { tol = u.value; sTol.value = String(tol); rerunAuto(); }
        else if (u.type === 'fill') { fill = u.value; setFillUI(); rerunAuto(); }
        else if (u.type === 'view') { view = { rot: u.rot, flip: u.flip }; relayout(); }
        bUndo.disabled = undo.length === 0;
      }
      function pushView() { pushUndo({ type: 'view', rot: view.rot, flip: view.flip }); }

      // ---------------------------------------------------------- transforms
      function normAngle(a) {
        a = a % (2 * Math.PI);
        if (a > Math.PI) a -= 2 * Math.PI;
        if (a <= -Math.PI) a += 2 * Math.PI;
        return a;
      }
      function snapRight(a) { // clean float noise for exact multiples of 90 degrees
        var q = Math.round(a / (Math.PI / 2));
        return Math.abs(a - q * Math.PI / 2) < 1e-6 ? q * Math.PI / 2 : a;
      }
      function turn() { view.rot = snapRight(normAngle(view.rot + Math.PI / 2)); relayout(); }
      function flipH() { view.rot = snapRight(normAngle(-view.rot)); view.flip = !view.flip; relayout(); }

      function currentAlpha() {
        var N = W * H, A = new Uint8Array(N);
        for (var i = 0; i < N; i++) { var e = edits[i]; A[i] = e === 1 ? 0 : e === 2 ? 255 : auto[i]; }
        return A;
      }
      // Rotation (radians) that makes the main axis upright / level, or null.
      function straightDelta() {
        var pa = principal(currentAlpha(), W, H);
        if (!pa || pa.elong < 1.15) return null;
        var phi = (view.flip ? Math.PI - pa.theta : pa.theta) + view.rot;
        var target = slotAxis(slot) === 'up' ? Math.PI / 2 : 0;
        var d = target - phi;
        d = d - Math.PI * Math.round(d / Math.PI); // nearest, axis is 180-periodic
        if (Math.abs(d) >= 25 * Math.PI / 180 || Math.abs(d) < 0.5 * Math.PI / 180) return null;
        return d;
      }
      function straighten(quiet) {
        var d = straightDelta();
        if (d === null) { if (!quiet) shake(bStraight); return false; }
        pushView();
        view.rot = normAngle(view.rot + d);
        relayout();
        return true;
      }

      // ---------------------------------------------------------- tolerance
      function rerunAuto() {
        if (!feats) return;
        var t0 = performance.now();
        var r = autoAlpha(feats, tol, fill, feats.hint, feats.edgeFlags);
        resizeAlpha(r.alpha, feats.W, feats.H, W, H, auto);
        info.lastAutoMs = performance.now() - t0;
        renderAll();
      }
      sTol.addEventListener('input', function () {
        if (tolStart === null) tolStart = tol;
        tol = Number(sTol.value);
        clearTimeout(tolTimer);
        tolTimer = setTimeout(rerunAuto, 60);
      });
      sTol.addEventListener('change', function () {
        tol = Number(sTol.value);
        if (tolStart !== null && tolStart !== tol) pushUndo({ type: 'tol', value: tolStart });
        tolStart = null;
        clearTimeout(tolTimer);
        rerunAuto();
      });
      sSize.addEventListener('input', function () { if (ringVisible) sizeRing(); });

      // ---------------------------------------------------------- brush
      var activeId = null, last = null, ringVisible = false;
      function setTool(t) {
        tool = tool === t ? null : t;
        bErase.classList.toggle('co-on', tool === 'erase');
        bPaint.classList.toggle('co-on', tool === 'paint');
        bErase.setAttribute('aria-pressed', String(tool === 'erase'));
        bPaint.setAttribute('aria-pressed', String(tool === 'paint'));
        canvas.classList.toggle('co-brush', !!tool);
        ring.className = 'co-ring' + (tool ? ' co-' + tool : '');
        if (!tool) { ring.style.display = 'none'; ringVisible = false; }
        renderAll();
      }
      function sizeRing() {
        var d = Number(sSize.value);
        ring.style.width = d + 'px'; ring.style.height = d + 'px';
      }
      function moveRing(ev) {
        if (!tool) return;
        var sr = stage.getBoundingClientRect();
        sizeRing();
        ring.style.left = (ev.clientX - sr.left) + 'px';
        ring.style.top = (ev.clientY - sr.top) + 'px';
        ring.style.display = 'block';
        ringVisible = true;
      }
      // Screen point -> source (crop) pixel, through the view transform.
      function toImg(ev) {
        var r = canvas.getBoundingClientRect(), s = r.width / DW;
        var dx = (ev.clientX - r.left) / s - DW / 2, dy = (ev.clientY - r.top) / s - DH / 2;
        var c = Math.cos(-view.rot), sn = Math.sin(-view.rot);
        var x = dx * c - dy * sn, y = dx * sn + dy * c;
        if (view.flip) x = -x;
        return { x: x + W / 2, y: y + H / 2, s: s };
      }
      function stamp(cx, cy, rad, val) {
        var x0 = Math.max(0, Math.floor(cx - rad)), x1 = Math.min(W - 1, Math.ceil(cx + rad));
        var y0 = Math.max(0, Math.floor(cy - rad)), y1 = Math.min(H - 1, Math.ceil(cy + rad));
        if (x1 < x0 || y1 < y0) return;
        var r2 = rad * rad;
        for (var y = y0; y <= y1; y++) {
          var dy = y + 0.5 - cy, dy2 = dy * dy, row = y * W;
          for (var x = x0; x <= x1; x++) {
            var dx = x + 0.5 - cx;
            if (dx * dx + dy2 <= r2) edits[row + x] = val;
          }
        }
        markDirty(x0, y0, x1, y1);
      }
      function strokeTo(p) {
        var rad = Math.max(1, Number(sSize.value) / 2 / p.s);
        var val = tool === 'erase' ? 1 : 2;
        if (!last) { stamp(p.x, p.y, rad, val); last = p; return; }
        var dx = p.x - last.x, dy = p.y - last.y, dist = Math.sqrt(dx * dx + dy * dy);
        var steps = Math.max(1, Math.ceil(dist / Math.max(1, rad / 3)));
        for (var k = 1; k <= steps; k++) stamp(last.x + dx * k / steps, last.y + dy * k / steps, rad, val);
        last = p;
      }
      canvas.addEventListener('pointerdown', function (ev) {
        if (!tool || !src || activeId !== null) return;
        ev.preventDefault();
        activeId = ev.pointerId;
        try { canvas.setPointerCapture(ev.pointerId); } catch (e) {}
        pushUndo({ type: 'edit', edits: edits.slice() });
        last = null;
        moveRing(ev);
        strokeTo(toImg(ev));
      });
      canvas.addEventListener('pointermove', function (ev) {
        moveRing(ev);
        if (ev.pointerId !== activeId) return;
        ev.preventDefault();
        var evs = (typeof ev.getCoalescedEvents === 'function') ? ev.getCoalescedEvents() : null;
        if (evs && evs.length) { for (var k = 0; k < evs.length; k++) strokeTo(toImg(evs[k])); }
        else strokeTo(toImg(ev));
      });
      function endStroke(ev) {
        if (ev.pointerId !== activeId) return;
        activeId = null; last = null;
        if (ev.pointerType !== 'mouse') { ring.style.display = 'none'; ringVisible = false; }
      }
      canvas.addEventListener('pointerup', endStroke);
      canvas.addEventListener('pointercancel', endStroke);
      canvas.addEventListener('pointerleave', function () {
        if (activeId === null) { ring.style.display = 'none'; ringVisible = false; }
      });

      // ---------------------------------------------------------- buttons
      bBack.addEventListener('click', function () { say('Back'); finish(null); });
      bUndo.addEventListener('click', function () { say('Undo'); doUndo(); });
      bTurn.addEventListener('click', function () { say('Turn'); pushView(); turn(); });
      bFlip.addEventListener('click', function () { say('Flip'); pushView(); flipH(); });
      bStraight.addEventListener('click', function () { say('Straight'); straighten(false); });
      bFill.addEventListener('click', function () {
        say('Fill'); pushUndo({ type: 'fill', value: fill }); fill = !fill; setFillUI(); rerunAuto();
      });
      bErase.addEventListener('click', function () { say('Erase'); setTool('erase'); });
      bPaint.addEventListener('click', function () { say('Paint'); setTool('paint'); });
      bDone.addEventListener('click', function () { say('Done'); done(); });

      function onKey(ev) {
        if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); finish(null); }
        else if ((ev.ctrlKey || ev.metaKey) && (ev.key === 'z' || ev.key === 'Z')) {
          ev.preventDefault(); ev.stopPropagation(); doUndo();
        }
      }
      document.addEventListener('keydown', onKey, true);

      function shake(b) {
        b = b || bDone;
        b.classList.remove('co-shake');
        void b.offsetWidth;
        b.classList.add('co-shake');
      }

      function done() {
        if (!src) return;
        var N = W * H, A = currentAlpha();
        if (!bbox(A, W, H, 8)) { shake(); return; }
        try { window.Cutout._internals.last = { crop: cropInfo, W: W, H: H, alpha: A, view: { rot: view.rot, flip: view.flip }, info: info }; } catch (e) {}
        // source pixels with the final alpha
        var id = sctx.createImageData(W, H), d = id.data, s = src.data;
        for (var i = 0; i < N; i++) { var p = i * 4; d[p] = s[p]; d[p + 1] = s[p + 1]; d[p + 2] = s[p + 2]; d[p + 3] = A[i]; }
        var full = document.createElement('canvas'); full.width = W; full.height = H;
        full.getContext('2d').putImageData(id, 0, 0);
        // apply the view (turn / flip / straighten)
        var vw = full, VW = W, VH = H;
        if (view.rot !== 0 || view.flip) {
          vw = document.createElement('canvas'); vw.width = DW; vw.height = DH; VW = DW; VH = DH;
          paintView(vw.getContext('2d'), full, DW, DH);
        }
        var vd = vw.getContext('2d').getImageData(0, 0, VW, VH).data, va = new Uint8Array(VW * VH);
        for (i = 0; i < va.length; i++) va[i] = vd[i * 4 + 3];
        var bb = bbox(va, VW, VH, 8);
        if (!bb) { shake(); return; }
        var x0 = Math.max(0, bb.x0 - 4), y0 = Math.max(0, bb.y0 - 4);
        var x1 = Math.min(VW - 1, bb.x1 + 4), y1 = Math.min(VH - 1, bb.y1 + 4);
        var cw = x1 - x0 + 1, ch = y1 - y0 + 1;
        var sc = Math.min(1, OUT_MAX / Math.max(cw, ch));
        var ow = Math.max(1, Math.round(cw * sc)), oh = Math.max(1, Math.round(ch * sc));
        var out = document.createElement('canvas'); out.width = ow; out.height = oh;
        var octx = out.getContext('2d');
        octx.imageSmoothingEnabled = true;
        try { octx.imageSmoothingQuality = 'high'; } catch (e) {}
        octx.drawImage(vw, x0, y0, cw, ch, 0, 0, ow, oh);
        setControls(false);
        busy.style.display = 'flex';
        out.toBlob(function (blob) {
          if (!blob) { busy.style.display = 'none'; setControls(true); shake(); return; }
          finish({ blob: blob, w: ow, h: oh });
        }, 'image/png');
      }

      // ---------------------------------------------------------- start
      function showBroken() {
        busy.style.display = 'none';
        canvas.style.display = 'none';
        var b = el('div', 'co-broken', stage);
        b.innerHTML = ICONS.broken;
        bBack.focus();
      }

      if (!(file instanceof Blob)) { showBroken(); return; }

      var tStart = performance.now();
      loadBitmap(file).then(function (bm) {
        if (finished) { releaseBitmap(bm); return; }
        info.decodeMs = performance.now() - tStart;
        return new Promise(function (r) { setTimeout(r, 30); }).then(function () {
          if (finished) { releaseBitmap(bm); return; }
          var t1 = performance.now();
          var frame = rasterize(bm, 0, 0, bm.w, bm.h, FRAME_MAX);
          var loc;
          try { loc = locate(frame, bm.w, bm.h); } catch (e) { loc = null; }
          if (!loc) loc = { crop: { x: 0, y: 0, w: bm.w, h: bm.h }, comp: null, k: bm.w / frame.w, model: bgModel(frame) };
          info.locateMs = performance.now() - t1;
          var t2 = performance.now();
          // Analyse the crop; if the part runs into a crop side that is not
          // the photo border, widen the crop and look again (twice at most).
          var c = loc.crop, sa;
          for (var tries = 0; ; tries++) {
            loc.crop = c;
            sa = rasterize(bm, c.x, c.y, c.w, c.h, ANA_MAX);
            feats = analyseCrop(sa, loc, bm.w, bm.h);
            if (tries >= 2) break;
            var cw = widenCrop(autoAlpha(feats, tol, fill, feats.hint, feats.edgeFlags).comp, feats, c, bm.w, bm.h);
            if (!cw) break;
            c = cw; info.widened = tries + 1;
          }
          var s = rasterize(bm, c.x, c.y, c.w, c.h, EDIT_MAX);
          releaseBitmap(bm);
          src = s; W = s.w; H = s.h;
          cropInfo = { x: c.x, y: c.y, w: c.w, h: c.h, bw: bm.w, bh: bm.h };
          info.featMs = performance.now() - t2;
          auto = new Uint8Array(W * H);
          edits = new Uint8Array(W * H);
          img = sctx.createImageData(W, H);
          img.data.set(s.data);
          srcCv.width = W; srcCv.height = H;
          rerunAuto();
          info.totalMs = performance.now() - tStart;
          if (finished) return;
          relayout();
          if (slotAutoStraight(slot)) { if (straighten(true)) info.autoStraight = view.rot; }
          busy.style.display = 'none';
          setControls(true);
        });
      }).catch(function (e) {
        console.warn('Cutout: could not load image', e);
        if (!finished) showBroken();
      });
    });
  }

  window.Cutout = {
    open: open,
    _internals: {
      analyse: analyse, autoMask: autoMask, bgModel: bgModel, features: features,
      autoAlpha: autoAlpha, principal: principal, last: null,
      locate: locate, analyseCrop: analyseCrop, strongProb: strongProb, pickComponent: pickComponent,
      refine: refine, finishMask: finishMask, widenCrop: widenCrop, loadBitmap: loadBitmap, rasterize: rasterize, OPT: OPT
    }
  };
})();
