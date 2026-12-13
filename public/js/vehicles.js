/* Brick Battle - window.VehicleArt (v3)
 * Six original built-in vehicles, drawn live on the battlefield canvas as small 3D brick models
 * seen by the game camera (ground foreshortened by TILT, heights by ZK). Every part is a lofted
 * solid (two or more outline loops) that is projected, back-face culled, lit by one sun and inked
 * (thin creases, thick silhouette), so hulls, turrets and wheels read as real chunky toys.
 * Animated parts are separate solids: turret / gun aim (any direction), recoil, wheels and track
 * links scroll with distance driven, rotors and fans spin, flags wave, headlights glow.
 * VehicleArt.draw(ctx, type, state)  - state below. Canvas transform must be CSS px.
 * VehicleArt.thumb(type, w, h)       - data: URL picture for the tray / parts grid.
 * No brands, no insignia: neutral base colours + a plain team stripe / flag.
 */
(function () {
  'use strict';
  var TILT = 0.6, ZK = 0.8, INK = '#1d1b2c';
  var TEAM = { blue: '#4a8cff', red: '#ff5a5f', green: '#2fb457', none: '#e9e4d4' };

  function nrm(x, y, z) { var l = Math.sqrt(x * x + y * y + z * z) || 1; return [x / l, y / l, z / l]; }
  var LIGHT = nrm(-0.45, 0.3, 0.84);   // sun: high, from the west, a little toward the camera
  var VIEW = nrm(0, ZK, TILT);         // direction toward the camera

  /* ---------- colour ---------- */
  var rgbCache = {};
  function rgb(hex) {
    var c = rgbCache[hex];
    if (c) return c;
    var n = parseInt(hex.slice(1), 16);
    c = rgbCache[hex] = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    return c;
  }
  var shadeCache = {};
  function shade(hex, f, fl) {
    var q = Math.round(f * 50), w = Math.round((fl || 0) * 8);
    var key = hex + q + ':' + w;
    var s = shadeCache[key];
    if (s) return s;
    var c = rgb(hex), ff = q / 50, out = [0, 0, 0];
    for (var i = 0; i < 3; i++) {
      var v = ff <= 1 ? c[i] * ff : c[i] + (255 - c[i]) * (ff - 1);
      v = v + (255 - v) * (w / 8) * 0.85;
      out[i] = Math.max(0, Math.min(255, Math.round(v)));
    }
    s = shadeCache[key] = 'rgb(' + out[0] + ',' + out[1] + ',' + out[2] + ')';
    return s;
  }
  function lit(n) { var d = n[0] * LIGHT[0] + n[1] * LIGHT[1] + n[2] * LIGHT[2]; return 0.56 + 0.5 * d; }

  /* ---------- projection state ---------- */
  var D = { c: null, ox: 0, oy: 0, k: 1, cy: 1, sy: 0, ca: 1, sa: 0, px: 0, py: 0, pz: 0, fl: 0, lw: 2, alt: 0 };
  function sub(ang, px, py, pz) { D.ca = Math.cos(ang); D.sa = Math.sin(ang); D.px = px; D.py = py; D.pz = pz; }
  function unsub() { D.ca = 1; D.sa = 0; D.px = 0; D.py = 0; D.pz = 0; }
  /** local [x,y,z] -> [sx, sy, wx, wy, wz] */
  function proj(p) {
    var x = p[0], y = p[1];
    var lx = D.px + x * D.ca - y * D.sa, ly = D.py + x * D.sa + y * D.ca, lz = D.pz + p[2] + D.alt;
    var wx = lx * D.cy - ly * D.sy, wy = lx * D.sy + ly * D.cy;
    return [D.ox + wx * D.k, D.oy + (wy * TILT - lz * ZK) * D.k, wx, wy, lz];
  }
  function newell(P) {
    var nx = 0, ny = 0, nz = 0;
    for (var i = 0; i < P.length; i++) {
      var a = P[i], b = P[(i + 1) % P.length];
      nx += (a[3] - b[3]) * (a[4] + b[4]);
      ny += (a[4] - b[4]) * (a[2] + b[2]);
      nz += (a[2] - b[2]) * (a[3] + b[3]);
    }
    return [nx, ny, nz];
  }

  /**
   * loft(loops, color, o): solid through outline loops (each an array of [x,y,z], same count).
   * o.top: colour for up-facing faces, o.cap: colour of end caps, o.soft: no interior creases,
   * o.caps:false (open ends), o.open (the loop is not closed), o.face(info) colour override,
   * o.lw: silhouette width factor. Faces are back-face culled; the silhouette (edges between a
   * visible and a hidden face) is inked thick, creases thin. Returns { cap0, cap1 } visibility.
   */
  var VIS = new Uint8Array(1024), NRM = new Float32Array(3072), FI = { band: 0, idx: 0, n: [0, 0, 1], kind: 'side' };
  function faceNormal(P, cx, cy, cz, out) {
    var nx = 0, ny = 0, nz = 0, fx = 0, fy = 0, fz = 0, m = P.length;
    for (var q = 0; q < m; q++) {
      var a = P[q], b = P[(q + 1) % m];
      nx += (a[3] - b[3]) * (a[4] + b[4]); ny += (a[4] - b[4]) * (a[2] + b[2]); nz += (a[2] - b[2]) * (a[3] + b[3]);
      fx += a[2]; fy += a[3]; fz += a[4];
    }
    var l = Math.sqrt(nx * nx + ny * ny + nz * nz);
    if (l < 1e-6) { out[0] = 0; out[1] = 0; out[2] = 0; return false; }
    nx /= l; ny /= l; nz /= l;
    if (nx * (fx / m - cx) + ny * (fy / m - cy) + nz * (fz / m - cz) < 0) { nx = -nx; ny = -ny; nz = -nz; }
    out[0] = nx; out[1] = ny; out[2] = nz;
    return nx * VIEW[0] + ny * VIEW[1] + nz * VIEW[2] > 0.015;
  }
  var NV = [0, 0, 0], QUAD = [null, null, null, null];
  var CREASE = [];
  function fillFace(P, col, soft) {
    var c = D.c;
    c.beginPath();
    c.moveTo(P[0][0], P[0][1]);
    for (var q = 1; q < P.length; q++) c.lineTo(P[q][0], P[q][1]);
    c.closePath();
    c.fillStyle = shade(col, lit(NV), D.fl);
    c.fill();
    if (!soft) CREASE.push(P.length === 4 && P === QUAD ? [P[0], P[1], P[2], P[3]] : P);
  }
  function loft(loops, color, o) {
    o = o || {};
    var c = D.c, i, j, nL = loops.length, n = loops[0].length, open = !!o.open, caps = o.caps !== false;
    var Q = new Array(nL), cx = 0, cy = 0, cz = 0;
    for (i = 0; i < nL; i++) {
      var row = new Array(n), L = loops[i];
      for (j = 0; j < n; j++) { var p = proj(L[j]); row[j] = p; cx += p[2]; cy += p[3]; cz += p[4]; }
      Q[i] = row;
    }
    var cnt = nL * n; cx /= cnt; cy /= cnt; cz /= cnt;
    var nb = nL - 1, res = { cap0: false, cap1: false };
    if (nb * n > VIS.length) { VIS = new Uint8Array(nb * n * 2); }
    c.lineJoin = 'round'; c.lineCap = 'round';
    for (i = 0; i < nb; i++) {
      for (j = 0; j < n; j++) {
        var k = i * n + j;
        VIS[k] = 0;
        var j2 = j + 1 === n ? 0 : j + 1;
        if (open && j2 === 0) continue;
        QUAD[0] = Q[i][j]; QUAD[1] = Q[i][j2]; QUAD[2] = Q[i + 1][j2]; QUAD[3] = Q[i + 1][j];
        if (!faceNormal(QUAD, cx, cy, cz, NV)) continue;
        VIS[k] = 1;
        var col = color;
        if (o.face) { FI.band = i; FI.idx = j; FI.n = NV; FI.kind = 'side'; col = o.face(FI) || color; }
        if (col === color && NV[2] > 0.72 && o.top) col = o.top;
        fillFace(QUAD, col, o.soft);
      }
    }
    if (caps) {
      res.cap0 = faceNormal(Q[0], cx, cy, cz, NV);
      if (res.cap0) fillFace(Q[0], o.cap || (NV[2] > 0.72 && o.top) || color, o.soft);
      res.cap1 = faceNormal(Q[nb], cx, cy, cz, NV);
      if (res.cap1) fillFace(Q[nb], o.cap || (NV[2] > 0.72 && o.top) || color, o.soft);
    }
    // thin creases of hard faces in one stroke
    if (CREASE.length) {
      c.beginPath();
      for (i = 0; i < CREASE.length; i++) {
        var F2 = CREASE[i];
        c.moveTo(F2[0][0], F2[0][1]);
        for (j = 1; j < F2.length; j++) c.lineTo(F2[j][0], F2[j][1]);
        c.closePath();
      }
      c.lineWidth = D.lw * 0.42; c.strokeStyle = 'rgba(29,27,44,.5)'; c.stroke();
      CREASE.length = 0;
    }
    // silhouette: edges of visible faces whose neighbour face is hidden
    c.beginPath();
    function seg(a, b) { c.moveTo(a[0], a[1]); c.lineTo(b[0], b[1]); }
    for (i = 0; i < nb; i++) {
      for (j = 0; j < n; j++) {
        if (!VIS[i * n + j]) continue;
        var jj = j + 1 === n ? 0 : j + 1;
        var below = i > 0 ? VIS[(i - 1) * n + j] : (caps && res.cap0 ? 1 : 0);
        var above = i < nb - 1 ? VIS[(i + 1) * n + j] : (caps && res.cap1 ? 1 : 0);
        var left = j > 0 ? VIS[i * n + j - 1] : (open ? 0 : VIS[i * n + n - 1]);
        var right = (j + 1 < n && !(open && j + 1 === n - 1)) ? VIS[i * n + j + 1] : (open ? 0 : VIS[i * n]);
        if (!below) seg(Q[i][j], Q[i][jj]);
        if (!above) seg(Q[i + 1][j], Q[i + 1][jj]);
        if (!left) seg(Q[i][j], Q[i + 1][j]);
        if (!right) seg(Q[i][jj], Q[i + 1][jj]);
      }
    }
    if (caps) {
      for (j = 0; j < n; j++) {
        var j3 = j + 1 === n ? 0 : j + 1, ex = !(open && j3 === 0);
        if (res.cap0 && !(ex && VIS[j])) seg(Q[0][j], Q[0][j3]);
        if (res.cap1 && !(ex && VIS[(nb - 1) * n + j])) seg(Q[nb][j], Q[nb][j3]);
      }
    }
    c.lineWidth = D.lw * (o.lw || 1); c.strokeStyle = INK; c.stroke();
    return res;
  }

  /* ---------- loop builders ---------- */
  /** rectangle in plane z, corners chamfered by ch (8 points, or 4 if ch=0) */
  function rect(x0, x1, y0, y1, z, ch) {
    if (!ch) return [[x0, y0, z], [x1, y0, z], [x1, y1, z], [x0, y1, z]];
    return [[x0 + ch, y0, z], [x1 - ch, y0, z], [x1, y0 + ch, z], [x1, y1 - ch, z], [x1 - ch, y1, z], [x0 + ch, y1, z], [x0, y1 - ch, z], [x0, y0 + ch, z]];
  }
  function box(x0, x1, y0, y1, z0, z1, col, o) {
    var ch = (o && o.ch) || 0;
    return loft([rect(x0, x1, y0, y1, z0, ch), rect(x0, x1, y0, y1, z1, ch)], col, o);
  }
  /** tapered block: bottom rect -> top rect */
  function taper(b, t, col, o) {
    var ch = (o && o.ch) || 0, cht = (o && o.cht != null) ? o.cht : ch;
    return loft([rect(b[0], b[1], b[2], b[3], b[4], ch), rect(t[0], t[1], t[2], t[3], t[4], cht)], col, o);
  }
  /** cross-section in the y-z plane at x: rounded/chamfered box half-width w, z0..z1 */
  function secX(x, w, z0, z1, ch, yc) {
    yc = yc || 0;
    if (!ch) return [[x, yc - w, z0], [x, yc + w, z0], [x, yc + w, z1], [x, yc - w, z1]];
    return [[x, yc - w + ch, z0], [x, yc + w - ch, z0], [x, yc + w, z0 + ch], [x, yc + w, z1 - ch], [x, yc + w - ch, z1], [x, yc - w + ch, z1], [x, yc - w, z1 - ch], [x, yc - w, z0 + ch]];
  }
  function circle(n, f) { var out = []; for (var i = 0; i < n; i++) { var a = i / n * Math.PI * 2; out.push(f(Math.cos(a), Math.sin(a), a)); } return out; }
  /** cylinder along x */
  function cylX(x0, x1, y, z, r, col, o, r1) {
    var n = (o && o.n) || 10;
    if (r1 == null) r1 = r;
    return loft([circle(n, function (cs, sn) { return [x0, y + cs * r, z + sn * r]; }), circle(n, function (cs, sn) { return [x1, y + cs * r1, z + sn * r1]; })], col, Object.assign({ soft: true }, o || {}));
  }
  /** cylinder along y (wheels), phase rotates the facets */
  function cylY(x, y0, y1, z, r, col, o) {
    var n = (o && o.n) || 12, ph = (o && o.ph) || 0;
    return loft([circle(n, function (cs, sn, a) { return [x + Math.cos(a + ph) * r, y0, z + Math.sin(a + ph) * r]; }),
      circle(n, function (cs, sn, a) { return [x + Math.cos(a + ph) * r, y1, z + Math.sin(a + ph) * r]; })], col, Object.assign({ soft: true }, o || {}));
  }
  /** vertical cylinder */
  function cylZ(x, y, z0, z1, r, col, o, r1) {
    var n = (o && o.n) || 10;
    if (r1 == null) r1 = r;
    return loft([circle(n, function (cs, sn) { return [x + cs * r, y + sn * r, z0]; }), circle(n, function (cs, sn) { return [x + cs * r1, y + sn * r1, z1]; })], col, Object.assign({ soft: true }, o || {}));
  }
  /** a brick stud (fast: two ellipses and a band) */
  function stud(x, y, z, col, r) {
    r = r || 6.5;
    var a = proj([x, y, z]), b = proj([x, y, z + 4.5]), c = D.c, rx = r * D.k, ry = r * TILT * D.k;
    c.beginPath();
    c.ellipse(a[0], a[1], rx, ry, 0, 0, Math.PI);
    c.lineTo(b[0] - rx, b[1]);
    c.ellipse(b[0], b[1], rx, ry, 0, Math.PI, Math.PI * 2, true);
    c.closePath();
    c.fillStyle = shade(col, 0.72, D.fl); c.fill();
    c.lineWidth = D.lw * 0.6; c.strokeStyle = INK; c.stroke();
    c.beginPath(); c.ellipse(b[0], b[1], rx, ry, 0, 0, Math.PI * 2);
    c.fillStyle = shade(col, 1.02, D.fl); c.fill(); c.stroke();
    c.beginPath(); c.ellipse(b[0] - rx * 0.25, b[1] - ry * 0.2, rx * 0.4, ry * 0.32, 0, 0, Math.PI * 2);
    c.fillStyle = 'rgba(255,255,255,.35)'; c.fill();
  }
  function line3(a, b, col, w) {
    var p = proj(a), q = proj(b), c = D.c;
    c.beginPath(); c.moveTo(p[0], p[1]); c.lineTo(q[0], q[1]);
    c.lineWidth = w * D.k; c.strokeStyle = col; c.lineCap = 'round'; c.stroke();
  }
  /** flat polygon (flags, glass, blades) with lighting */
  function poly(pts, col, o) {
    var P = pts.map(proj), nn = newell(P), l = Math.sqrt(nn[0] * nn[0] + nn[1] * nn[1] + nn[2] * nn[2]) || 1, c = D.c;
    nn = [nn[0] / l, nn[1] / l, nn[2] / l];
    if (nn[0] * VIEW[0] + nn[1] * VIEW[1] + nn[2] * VIEW[2] < 0) nn = [-nn[0], -nn[1], -nn[2]];
    c.beginPath(); c.moveTo(P[0][0], P[0][1]);
    for (var i = 1; i < P.length; i++) c.lineTo(P[i][0], P[i][1]);
    c.closePath();
    if (o && o.alpha != null) c.globalAlpha = o.alpha;
    c.fillStyle = (o && o.flat) ? col : shade(col, lit(nn), D.fl); c.fill();
    c.globalAlpha = 1;
    if (!o || o.ink !== false) { c.lineWidth = D.lw * ((o && o.lw) || 0.7); c.strokeStyle = INK; c.lineJoin = 'round'; c.stroke(); }
  }
  function glow(p, r, col, a) {
    var s = proj(p), c = D.c, R = r * D.k;
    var g = c.createRadialGradient(s[0], s[1], 0, s[0], s[1], R);
    g.addColorStop(0, col.replace('A', a)); g.addColorStop(1, col.replace('A', 0));
    c.fillStyle = g; c.beginPath(); c.arc(s[0], s[1], R, 0, Math.PI * 2); c.fill();
  }
  /** visible side of the vehicle (local y sign that faces the camera) */
  function nearSide() { return D.cy >= 0 ? 1 : -1; }

  /* ---------- shared parts ---------- */
  function wheel(x, ySide, yIn, w, z, r, roll, tire, rim, o) {
    o = o || {};
    var yOut = ySide * (Math.abs(yIn) + w), y0 = ySide * Math.abs(yIn);
    var ph = -roll / r;
    var F = cylY(x, y0, yOut, z, r, tire, { n: 14, ph: ph });
    if (!F.cap1) return;   // outer face hidden (far side)
    var ye = yOut + ySide * 1.5;
    // tyre tread blocks around the rim edge (they turn with the wheel)
    var c = D.c, k;
    c.lineWidth = D.lw * 0.5; c.strokeStyle = 'rgba(0,0,0,.35)';
    c.beginPath();
    for (k = 0; k < 10; k++) {
      var a = ph + k / 10 * Math.PI * 2;
      var p1 = proj([x + Math.cos(a) * r * 0.97, ye, z + Math.sin(a) * r * 0.97]), p2 = proj([x + Math.cos(a) * r * 0.8, ye, z + Math.sin(a) * r * 0.8]);
      c.moveTo(p1[0], p1[1]); c.lineTo(p2[0], p2[1]);
    }
    c.stroke();
    // rim + hub (a short cylinder sticking out) + spinning bolts
    cylY(x, ye - ySide * 1, ye + ySide * (o.hubOut || 3), z, r * (o.rimR || 0.58), rim, { n: 12, ph: ph });
    var hy = ye + ySide * (o.hubOut || 3) + ySide * 0.5;
    var hub = proj([x, hy, z]);
    c.beginPath(); c.ellipse(hub[0], hub[1], r * 0.2 * D.k, r * 0.2 * ZK * D.k, 0, 0, Math.PI * 2);
    c.fillStyle = shade(rim, 0.6, D.fl); c.fill(); c.lineWidth = D.lw * 0.5; c.strokeStyle = INK; c.stroke();
    c.fillStyle = INK;
    for (k = 0; k < 5; k++) {
      var b = ph + k / 5 * Math.PI * 2, bp = proj([x + Math.cos(b) * r * 0.38, hy, z + Math.sin(b) * r * 0.38]);
      c.beginPath(); c.arc(bp[0], bp[1], Math.max(0.8, r * 0.07 * D.k), 0, Math.PI * 2); c.fill();
    }
  }
  function flag(base, h, team, t, size) {
    size = size || 1;
    var top = [base[0], base[1], base[2] + h];
    line3(base, top, INK, 2.6);
    line3(base, top, '#c9ccd6', 1.2);
    var wv = Math.sin(t * 7) * 4 * size, wv2 = Math.sin(t * 7 + 1.4) * 5 * size;
    poly([[top[0], top[1], top[2]], [top[0] - 26 * size, top[1] + wv, top[2] - 4 + wv2 * 0.3], [top[0] - 22 * size, top[1] + wv2, top[2] - 16 * size], [top[0], top[1], top[2] - 16 * size]], TEAM[team] || TEAM.none, { lw: 0.6 });
    var tp = proj(top), c = D.c;
    c.beginPath(); c.arc(tp[0], tp[1], 2.4 * D.k, 0, 6.2832); c.fillStyle = '#ffd23f'; c.fill(); c.lineWidth = D.lw * 0.5; c.strokeStyle = INK; c.stroke();
  }
  function headlight(x, y, z, r, on) {
    cylX(x - 3, x + 2, y, z, r, '#c9ccd6', { n: 10 });
    var p = proj([x + 2.5, y, z]), c = D.c;
    c.beginPath(); c.ellipse(p[0], p[1], Math.max(0.8, r * 0.25 * D.k), r * 0.78 * ZK * D.k, 0, 0, 6.2832);
    c.fillStyle = on ? '#fff6b0' : '#e6e0b8'; c.fill();
    if (on) glow([x + 8, y, z], r * 4, 'rgba(255,240,150,A)', 0.55);
  }
  function muzzleFlash(tip, dirAng, s, size) {
    if (!(s.flash > 0)) return;
    var c = D.c, f = s.flash, p = proj(tip), L = size * (0.6 + f * 0.6);
    var e = proj([tip[0] + Math.cos(dirAng) * L, tip[1] + Math.sin(dirAng) * L, tip[2]]);
    var dx = e[0] - p[0], dy = e[1] - p[1], dl = Math.hypot(dx, dy) || 1, nx = -dy / dl, ny = dx / dl, wdt = size * 0.45 * D.k * f;
    c.globalAlpha = Math.min(1, f * 1.4);
    c.beginPath(); c.moveTo(p[0] + nx * wdt * 0.4, p[1] + ny * wdt * 0.4); c.lineTo(e[0], e[1]); c.lineTo(p[0] - nx * wdt * 0.4, p[1] - ny * wdt * 0.4);
    c.quadraticCurveTo(p[0] + dx * 0.35 - nx * wdt * 1.3, p[1] + dy * 0.35 - ny * wdt * 1.3, p[0] + dx * 0.55, p[1] + dy * 0.55);
    c.quadraticCurveTo(p[0] + dx * 0.35 + nx * wdt * 1.3, p[1] + dy * 0.35 + ny * wdt * 1.3, p[0] + nx * wdt * 0.4, p[1] + ny * wdt * 0.4);
    c.fillStyle = '#ffb02e'; c.fill(); c.lineWidth = D.lw * 0.6; c.strokeStyle = INK; c.stroke();
    c.beginPath(); c.arc(p[0] + dx * 0.25, p[1] + dy * 0.25, size * 0.28 * D.k * f, 0, 6.2832); c.fillStyle = '#fff6b0'; c.fill();
    c.globalAlpha = 1;
  }
  function scorch(pts) {   // dark soot dabs when damaged
    var c = D.c;
    c.fillStyle = 'rgba(30,25,25,.45)';
    pts.forEach(function (q) { var p = proj(q); c.beginPath(); c.ellipse(p[0], p[1], q[3] * D.k, q[3] * TILT * D.k, 0.4, 0, 6.2832); c.fill(); });
  }

  /* ---------- models (local frame: x forward, y right side, z up; origin at ground centre) ---------- */
  var C = {
    olive: '#7d9445', oliveD: '#56682c', sand: '#d9b26a', sandD: '#a9843f', steel: '#8c98a6', steelD: '#5c6672',
    rubber: '#35353d', metal: '#b9c0c9', canvas: '#9a9461', glass: '#8fd3ff', grey: '#9aa3ad', slate: '#6f7d8c', hull: '#c7cdd3', orange: '#f08a2e'
  };

  function tank(s) {
    var t = s.t || 0, roll = s.roll || 0, near = nearSide(), far = -near, team = s.team;
    var body = C.olive, dark = C.oliveD;
    var TX0 = -118, TX1 = 118, TZ0 = 3, TZ1 = 46, TW = 24, TY = 44;
    function trackSide(side) {
      var r = (TZ1 - TZ0) / 2, zc = TZ0 + r, pts = [], n = 7, i, a;
      for (i = 0; i <= n; i++) { a = -Math.PI / 2 + i / n * Math.PI; pts.push([TX1 - r + Math.cos(a) * r, zc + Math.sin(a) * r]); }
      for (i = 0; i <= n; i++) { a = Math.PI / 2 + i / n * Math.PI; pts.push([TX0 + r + Math.cos(a) * r * 0.9, zc + Math.sin(a) * r * 0.9 + 3]); }
      var yi = side * TY, yo = side * (TY + TW);
      var F = loft([pts.map(function (p) { return [p[0], yi, p[1]]; }), pts.map(function (p) { return [p[0], yo, p[1]]; })], C.rubber, { soft: true, top: '#4a4a52' });
      // moving links on the top run + the visible outer face rims
      var c = D.c, sp = 13, off = ((roll % sp) + sp) % sp, x;
      c.beginPath();
      for (x = TX0 + r + off - sp; x < TX1 - r; x += sp) {
        if (x < TX0 + r) continue;
        var a1 = proj([x, yi, TZ1 + 0.5]), a2 = proj([x, yo, TZ1 + 0.5]);
        c.moveTo(a1[0], a1[1]); c.lineTo(a2[0], a2[1]);
      }
      c.lineWidth = D.lw * 0.7; c.strokeStyle = 'rgba(0,0,0,.55)'; c.stroke();
      var outerVis = F.cap1;
      if (outerVis) {
        // grousers along the outer edge, scrolling backwards along the bottom / forward on top
        c.beginPath();
        for (x = TX0 + r + off - sp; x < TX1 - r; x += sp) {
          if (x < TX0 + r) continue;
          var b1 = proj([x, yo + side * 0.5, TZ1 - 1]), b2 = proj([x, yo + side * 0.5, TZ1 - 6]);
          var c1 = proj([TX1 + TX0 - x, yo + side * 0.5, TZ0 + 1]), c2 = proj([TX1 + TX0 - x, yo + side * 0.5, TZ0 + 6]);
          c.moveTo(b1[0], b1[1]); c.lineTo(b2[0], b2[1]); c.moveTo(c1[0], c1[1]); c.lineTo(c2[0], c2[1]);
        }
        c.lineWidth = D.lw * 0.6; c.strokeStyle = '#6a6a72'; c.stroke();
        // road wheels, drive sprocket, idler
        [-78, -40, -2, 36, 74].forEach(function (wx) { wheel(wx, side, TY + TW - 6, 7, 17, 14, roll, '#4b4f55', C.metal, { rimR: 0.72, hubOut: 2 }); });
        wheel(98, side, TY + TW - 6, 7, 28, 12, roll, '#4b4f55', C.steel, { rimR: 0.8, hubOut: 2 });
        wheel(-100, side, TY + TW - 6, 7, 26, 11, roll, '#4b4f55', C.steel, { rimR: 0.8, hubOut: 2 });
      }
    }
    trackSide(far);
    // lower hull between tracks (visible at the ends during a turn)
    box(-110, 110, -TY, TY, 8, 44, dark, { ch: 0 });
    trackSide(near);
    // fender plates over the tracks
    taper([-124, 126, -70, 70, 44], [-122, 122, -70, 70, 50], dark, { ch: 3 });
    box(-120, -78, far * 58, far * 70, 50, 64, dark, { ch: 2 });      // far stowage box
    // superstructure with sloped glacis + sloped sides
    taper([-114, 100, -58, 58, 50], [-104, 66, -48, 48, 76], body, { ch: 8, cht: 7 });
    box(-120, -78, near * 58, near * 70, 50, 64, dark, { ch: 2 });    // near stowage boxes
    box(-70, -40, near * 59, near * 69, 50, 60, '#6a7a3c', { ch: 2 });
    // engine deck grille + studs
    var c = D.c, i;
    c.beginPath();
    for (i = 0; i < 5; i++) { var g1 = proj([-96 + i * 7, -30, 76.5]), g2 = proj([-96 + i * 7, 30, 76.5]); c.moveTo(g1[0], g1[1]); c.lineTo(g2[0], g2[1]); }
    c.lineWidth = D.lw * 0.6; c.strokeStyle = 'rgba(29,27,44,.6)'; c.stroke();
    // headlights on the glacis
    headlight(98, near * 44, 56, 6, s.crew);
    headlight(98, far * 44, 56, 6, false);
    // tow hooks + front plate bolts
    [-1, 1].forEach(function (sd) { stud(80, sd * 30, 66, body, 4.5); });
    // exhaust stack (rear, far side first)
    cylZ(-102, far * 36, 76, 88, 5.5, '#5b5d63', { n: 8 });
    if (s.dmg > 0.5) scorch([[-60, 20, 76.5, 14], [30, -22, 76.5, 10]]);
    // ---- turret (rotates independently)
    var aim = (s.aim == null ? s.yaw : s.aim) - s.yaw;
    var piv = [-10, 0, 76];
    sub(aim, piv[0], piv[1], piv[2]);
    var rec = (s.recoil || 0) * 13;
    var barrelBack = Math.sin(aim + s.yaw) < -0.15;   // pointing away from the camera
    function barrel() {
      cylX(46 - rec, 132 - rec, 0, 17, 6.5, C.oliveD, { n: 10 }, 5.5);
      cylX(84 - rec, 102 - rec, 0, 17, 9, '#64773a', { n: 10 });          // fume extractor
      cylX(130 - rec, 150 - rec, 0, 17, 9, '#4d5a2c', { n: 10 });
      cylX(150 - rec, 152 - rec, 0, 17, 5, '#26262c', { n: 8 });
    }
    if (barrelBack) barrel();
    cylZ(0, 0, -2, 4, 46, dark, { n: 16 });                       // turret ring
    taper([-58, 44, -46, 46, 2], [-52, 34, -42, 42, 14], body, { ch: 16, cht: 15 });
    taper([-52, 34, -42, 42, 14], [-50, 31, -40, 40, 21], TEAM[team] || TEAM.none, { ch: 15, cht: 14 });   // team band
    taper([-50, 31, -40, 40, 21], [-42, 22, -32, 32, 34], body, { ch: 14, cht: 11 });
    [far, near].forEach(function (sd) {   // smoke launchers on the turret cheeks
      cylX(18, 30, sd * 36, 18, 3.6, '#3b4049', { n: 6 }); cylX(18, 30, sd * 30, 24, 3.6, '#3b4049', { n: 6 });
    });
    box(32 - rec * 0.3, 50 - rec * 0.3, -17, 17, 8, 28, dark, { ch: 4 });     // mantlet
    if (!barrelBack) barrel();
    // bustle box + hatch + studs
    box(-64, -50, -26, 26, 10, 26, dark, { ch: 3 });
    cylZ(-14, near * 14, 34, 39, 12, dark, { n: 12 });
    cylZ(-14, near * 14, 39, 41, 9, body, { n: 12 });
    // commander's machine gun on the hatch ring
    box(-20, -6, near * 14 - 3, near * 14 + 3, 41, 47, '#2f3036');
    cylX(-6, 18, near * 14, 45, 1.8, '#2f3036', { n: 6 });
    stud(-30, far * 14, 34, body); stud(4, far * 14, 34, body); stud(4, near * 12, 34, body);
    // coaxial periscope
    box(8, 16, far * 26 - 4, far * 26 + 4, 34, 41, '#3b4049');
    var tipA = aim + s.yaw;
    muzzleFlash([153 - rec, 0, 17], 0, s, 34);
    flag([-40, far * 28, 34], 64, team, t, 1);
    unsub();
    D.tipAng = tipA;
  }

  function jeep(s) {
    var t = s.t || 0, roll = s.roll || 0, near = nearSide(), far = -near, team = s.team;
    var body = C.sand, dark = C.sandD;
    [62, -62].forEach(function (x) { wheel(x, far, 34, 16, 22, 22, roll, C.rubber, '#d8d2bf'); });
    // chassis + tub
    box(-94, 94, -36, 36, 12, 22, '#4a4a50', { ch: 0 });
    taper([-92, 40, -44, 44, 20], [-90, 36, -46, 46, 54], body, { ch: 8 });
    // hood sloping down to the grille
    taper([36, 96, -42, 42, 20], [36, 92, -40, 40, 54], body, { ch: 7, cht: 6 });
    taper([36, 92, -40, 40, 54], [38, 86, -36, 36, 58], body, { ch: 6, cht: 5 });
    box(50, 84, -6, 6, 58, 59.5, TEAM[team] || TEAM.none);   // hood stripe
    // grille + lights
    var c = D.c;
    headlight(96, near * 28, 44, 7, s.crew); headlight(96, far * 28, 44, 7, false);
    box(94, 99, -14, 14, 26, 46, '#3b3f46');
    // fenders (flat plates over the wheels)
    [62, -62].forEach(function (x) {
      [far, near].forEach(function (sd) { taper([x - 26, x + 26, sd * 44, sd * 58, 46], [x - 24, x + 24, sd * 44, sd * 58, 50], dark, { ch: 0 }); });
    });
    // seats + inside floor
    box(-84, 30, -38, 38, 50, 52, '#5f5a4c');
    box(-8, 18, -34, -4, 52, 74, '#6a4a3a', { ch: 3 }); box(-8, 18, 4, 34, 52, 74, '#6a4a3a', { ch: 3 });
    // spare tyre + jerrycans on the back, whip antenna
    cylX(-104, -94, 0, 42, 17, C.rubber, { n: 12 });
    box(-104, -92, far * 26, far * 40, 22, 48, '#55663a', { ch: 2 }); box(-104, -92, near * 26, near * 40, 22, 48, '#55663a', { ch: 2 });
    line3([-86, far * 38, 52], [-96, far * 38, 150], INK, 2.2); line3([-86, far * 38, 52], [-96, far * 38, 150], '#9aa0ad', 1);
    // side stripe (team)
    box(-70, 28, near * 46, near * 46.6, 32, 40, TEAM[team] || TEAM.none);
    // windscreen frame (folded up) - glass then frame
    poly([[34, -40, 58], [34, 40, 58], [26, 40, 92], [26, -40, 92]], C.glass, { alpha: 0.55, flat: true, ink: false });
    box(25, 34, -42, -36, 56, 94, dark); box(25, 34, 36, 42, 56, 94, dark); box(24, 33, -42, 42, 90, 96, dark);
    // roll bar
    box(-70, -64, -42, -36, 52, 98, '#4a4a50'); box(-70, -64, 36, 42, 52, 98, '#4a4a50'); box(-71, -63, -42, 42, 94, 100, '#4a4a50');
    // mounted gun on a post
    cylZ(-34, 0, 52, 88, 4, '#4a4a50', { n: 8 });
    var aim = (s.aim == null ? s.yaw : s.aim) - s.yaw, rec = (s.recoil || 0) * 6;
    sub(aim, -34, 0, 88);
    var back = Math.sin(aim + s.yaw) < -0.15;
    function gun() { cylX(18 - rec, 66 - rec, 0, 6, 3.8, '#2f3036', { n: 8 }); cylX(54 - rec, 68 - rec, 0, 6, 5.2, '#2f3036', { n: 8 }); }
    if (back) gun();
    box(-14, 20, -7, 7, 0, 13, '#3b3f46', { ch: 2 });
    box(-6, 8, far * 7, far * 17, 2, 12, '#59604a', { ch: 1 });   // ammo box
    taper([-10, 6, -14, 14, 6], [-8, 2, -12, 12, 26], '#5c6672', { ch: 3 });   // gun shield
    if (!back) gun();
    muzzleFlash([65 - rec, 0, 6], 0, s, 22);
    unsub();
    stud(-50, far * 20, 52, body); stud(-50, near * 20, 52, body);
    flag([-90, far * 40, 54], 56, team, t, 0.8);
    [62, -62].forEach(function (x) { wheel(x, near, 34, 16, 22, 22, roll, C.rubber, '#d8d2bf'); });
    if (s.dmg > 0.5) scorch([[60, 10, 59, 12], [-40, -20, 52, 10]]);
  }

  function truck(s) {
    var t = s.t || 0, roll = s.roll || 0, near = nearSide(), far = -near, team = s.team;
    var body = '#6f7f55', dark = '#4f5c3b', tarp = C.canvas;
    var wx = [96, -36, -92];
    wx.forEach(function (x) { wheel(x, far, 38, 18, 24, 24, roll, C.rubber, '#a3ab96'); });
    box(-136, 136, -38, 38, 14, 28, '#3d3e44');
    // cab
    taper([66, 138, -50, 50, 26], [66, 134, -50, 50, 62], body, { ch: 8 });
    taper([66, 134, -50, 50, 62], [70, 108, -46, 46, 104], body, { ch: 8, cht: 7 });
    // windscreen + side window
    poly([[128, -40, 66], [128, 40, 66], [108.5, 38, 100], [108.5, -38, 100]], C.glass, { flat: false, lw: 0.6 });
    poly([[78, near * 50.6, 70], [102, near * 50.6, 70], [102, near * 48, 96], [78, near * 48, 96]], C.glass, { lw: 0.6 });
    box(70, 100, near * 50, near * 51, 34, 42, TEAM[team] || TEAM.none);     // door stripe
    headlight(138, near * 38, 40, 7, s.crew); headlight(138, far * 38, 40, 7, false);
    box(136, 141, -26, 26, 28, 52, '#3b3f46');
    box(140, 146, -50, 50, 22, 30, '#4a4a50');   // bumper
    stud(88, 0, 104, body); stud(88, far * 24, 104, body); stud(88, near * 24, 104, body);
    // exhaust pipe behind the cab
    cylZ(60, far * 46, 40, 112, 4.5, '#5b5d63', { n: 8 });
    // cargo bed
    box(-138, 60, -52, 52, 28, 40, dark);
    taper([-138, 60, -52, 52, 40], [-138, 60, -52, 52, 58], body, { ch: 0 });
    // canvas tarp: an arched tunnel along x
    var arch = function (x) {
      var pts = [], n = 8;
      for (var i = 0; i <= n; i++) { var a = Math.PI - i / n * Math.PI; pts.push([x, Math.cos(a) * 52, 58 + 30 + Math.sin(a) * 34]); }
      pts.push([x, 52, 58]); pts.push([x, -52, 58]);
      return pts;
    };
    loft([arch(-138), arch(58)], tarp, { soft: false });
    // tarp ribs + team band on the tarp side
    var c = D.c;
    [-100, -60, -20, 20].forEach(function (x) {
      c.beginPath();
      for (var i = 0; i <= 8; i++) { var a = Math.PI - i / 8 * Math.PI, p = proj([x, Math.cos(a) * 52.6, 88 + Math.sin(a) * 34.6]); if (i) c.lineTo(p[0], p[1]); else c.moveTo(p[0], p[1]); }
      c.lineWidth = D.lw * 0.7; c.strokeStyle = 'rgba(29,27,44,.5)'; c.stroke();
    });
    poly([[-120, near * 52.8, 64], [40, near * 52.8, 64], [40, near * 52.8, 78], [-120, near * 52.8, 78]], TEAM[team] || TEAM.none, { lw: 0.6 });
    flag([60, far * 44, 104], 50, team, t, 0.8);
    wx.forEach(function (x) { wheel(x, near, 38, 18, 24, 24, roll, C.rubber, '#a3ab96'); });
    // mud flaps + side fuel tank + step
    box(-126, -122, near * 40, near * 56, 12, 34, '#2a2a30');
    cylX(12, 60, near * 46, 32, 11, '#9aa3ad', { n: 12 });
    box(62, 70, near * 46, near * 58, 22, 26, '#4a4a50');
    if (s.dmg > 0.5) scorch([[100, 0, 104, 12], [-60, 20, 122, 16]]);
  }

  function armour(s) {
    var t = s.t || 0, roll = s.roll || 0, near = nearSide(), far = -near, team = s.team;
    var body = C.slate, dark = '#4f5b68';
    var wx = [74, 4, -66];
    wx.forEach(function (x) { wheel(x, far, 40, 16, 21, 21, roll, C.rubber, '#c3c9d0'); });
    box(-112, 112, -40, 40, 12, 30, '#3d3e44');
    // wedge hull: lower body with sloped skirts, upper with sloped sides and nose
    taper([-118, 118, -50, 50, 22], [-120, 124, -58, 58, 44], dark, { ch: 10, cht: 12 });
    taper([-120, 124, -58, 58, 44], [-108, 84, -44, 44, 78], body, { ch: 12, cht: 10 });
    // vision slits on the sloped front + side hatch
    box(76, 82, -26, 26, 62, 66, '#20242a');
    poly([[-10, near * 51, 50], [30, near * 51, 50], [24, near * 46.5, 70], [-6, near * 46.5, 70]], dark, { lw: 0.6 });
    headlight(122, near * 40, 50, 6, s.crew); headlight(122, far * 40, 50, 6, false);
    // side stripe
    poly([[-100, near * 55.5, 48], [100, near * 55.5, 48], [100, near * 54.2, 54], [-100, near * 54.2, 54]], TEAM[team] || TEAM.none, { lw: 0.5 });
    // roof studs + spare wheel
    stud(-80, far * 24, 78, body); stud(-80, near * 24, 78, body); stud(-60, far * 24, 78, body); stud(-60, near * 24, 78, body);
    cylY(-92, far * 44, far * 56, 70, 18, C.rubber, { n: 12 });
    // small turret with a machine gun
    var aim = (s.aim == null ? s.yaw : s.aim) - s.yaw, rec = (s.recoil || 0) * 6;
    sub(aim, 6, 0, 78);
    var back = Math.sin(aim + s.yaw) < -0.15;
    function gun() { cylX(24 - rec, 70 - rec, 0, 12, 3.6, '#2f3036', { n: 8 }); cylX(58 - rec, 72 - rec, 0, 12, 5, '#2f3036', { n: 8 }); }
    if (back) gun();
    cylZ(0, 0, 0, 10, 30, dark, { n: 8 });
    cylZ(0, 0, 10, 15, 30, TEAM[team] || TEAM.none, { n: 8 }, 28);
    cylZ(0, 0, 15, 26, 28, body, { n: 8 }, 22);
    box(18, 30, -10, 10, 6, 20, dark, { ch: 2 });
    [far, near].forEach(function (sd) { cylX(10, 22, sd * 24, 14, 3.2, '#3b4049', { n: 6 }); cylX(10, 22, sd * 20, 20, 3.2, '#3b4049', { n: 6 }); });
    if (!back) gun();
    muzzleFlash([73 - rec, 0, 12], 0, s, 22);
    stud(-6, 0, 26, body);
    unsub();
    flag([-96, near * 30, 78], 62, team, t, 0.9);
    wx.forEach(function (x) { wheel(x, near, 40, 16, 21, 21, roll, C.rubber, '#c3c9d0'); });
    if (s.dmg > 0.5) scorch([[40, -10, 78, 14], [-50, 20, 78, 12]]);
  }

  function heli(s) {
    var t = s.t || 0, near = nearSide(), far = -near, team = s.team;
    var body = '#5f7a5a', dark = '#425740';
    // skids (far first)
    [far, near].forEach(function (sd) {
      box(-60, 70, sd * 34 - 3, sd * 34 + 3, 0, 5, '#3b3f46', { ch: 0 });
      box(66, 80, sd * 34 - 3, sd * 34 + 3, 3, 9, '#3b3f46');
      box(-38, -32, sd * 34 - 2, sd * 30, 4, 30, '#3b3f46'); box(36, 42, sd * 34 - 2, sd * 30, 4, 30, '#3b3f46');
    });
    // tail boom (tapered tube) + fin + stabiliser
    loft([secX(-40, 14, 56, 82, 5), secX(-190, 5, 70, 80, 2)], body, {});
    loft([secX(-150, 2, 80, 80, 0).map(function (p, i) { return p; }), secX(-150, 2, 80, 80, 0)], body, { caps: false });
    taper([-200, -166, -3, 3, 74], [-206, -186, -2, 2, 118], dark, { ch: 0 });          // fin
    taper([-186, -160, -26, 26, 74], [-184, -164, -24, 24, 77], dark, { ch: 3 });      // stabiliser
    poly([[-150, near * 7, 73], [-100, near * 9.5, 71], [-100, near * 10.5, 78], [-150, near * 6, 79]], TEAM[team] || TEAM.none, { lw: 0.5 });
    // tail rotor (spins in the x-z plane on the near side of the fin)
    var tr = (s.rotor || 0) * 1.7, trc = [-196, near * 5, 100], c = D.c, i;
    for (i = 0; i < 2; i++) {
      var a = tr + i * Math.PI, dx = Math.cos(a) * 20, dz = Math.sin(a) * 20;
      line3([trc[0] - dx, trc[1], trc[2] - dz], [trc[0] + dx, trc[1], trc[2] + dz], INK, 4.5);
      line3([trc[0] - dx, trc[1], trc[2] - dz], [trc[0] + dx, trc[1], trc[2] + dz], '#d5dbe8', 2.4);
    }
    function wing(sd) {
      box(-8, 26, sd * 30, sd * 64, 46, 50, dark, { ch: 0 });
      cylX(-14, 32, sd * 58, 38, 7.5, '#3b3f46', { n: 8 });
      cylX(32, 40, sd * 58, 38, 7.5, C.orange, { n: 8 }, 3);
      box(4, 12, sd * 56 - 2, sd * 56 + 2, 40, 46, '#3b3f46');
    }
    wing(far);
    // body pod: sections along x (rear -> nose)
    var secs = [secX(-48, 22, 30, 82, 10), secX(-10, 34, 22, 96, 14), secX(48, 34, 22, 92, 14), secX(92, 24, 30, 72, 12), secX(116, 10, 40, 56, 6)];
    loft(secs, body, {
      face: function (F) {
        // glass canopy on the front upper band
        if (F.band === 2 && (F.idx >= 3 && F.idx <= 6)) return C.glass;
        if (F.band === 3 && (F.idx >= 2 && F.idx <= 7)) return C.glass;
        if (F.band === 2 && F.n[2] > 0.5) return C.glass;
        return null;
      }
    });
    wing(near);
    loft([secX(110, 7, 30, 42, 3), secX(122, 4, 32, 40, 2)], '#2f3036', {});   // nose sensor
    // canopy frame line + glare
    var g1 = proj([60, near * 30, 86]), g2 = proj([96, near * 18, 70]);
    c.beginPath(); c.moveTo(g1[0], g1[1]); c.lineTo(g2[0], g2[1]); c.lineWidth = 3 * D.k; c.strokeStyle = 'rgba(255,255,255,.75)'; c.stroke();
    // door + team stripe
    poly([[-6, near * 34.5, 40], [34, near * 34.5, 40], [34, near * 34.5, 76], [-6, near * 34.5, 76]], dark, { lw: 0.6 });
    poly([[-44, near * 26, 50], [-10, near * 34.4, 46], [-10, near * 34.4, 54], [-44, near * 26, 58]], TEAM[team] || TEAM.none, { lw: 0.5 });
    // engine housing + exhausts
    taper([-30, 34, -22, 22, 94], [-24, 26, -16, 16, 110], dark, { ch: 6 });
    cylX(-34, -20, far * 18, 102, 5, '#3b3f46', { n: 8 });
    stud(10, far * 10, 110, dark); stud(-8, near * 8, 110, dark);
    // nose gun (turns a bit toward the target)
    var aim = (s.aim == null ? s.yaw : s.aim) - s.yaw;
    var lim = Math.max(-0.9, Math.min(0.9, Math.atan2(Math.sin(aim), Math.cos(aim))));
    sub(lim, 104, 0, 30);
    var rec = (s.recoil || 0) * 5;
    box(-6, 6, -6, 6, -6, 2, '#2f3036');
    cylX(0 - rec, 34 - rec, 0, -4, 2.8, '#2f3036', { n: 8 });
    muzzleFlash([36 - rec, 0, -4], 0, s, 20);
    unsub();
    flag([-150, near * 3, 80], 40, team, t, 0.6);
    // main rotor: mast + blur disc + 4 blades
    cylZ(4, 0, 110, 126, 4, '#3b3f46', { n: 8 });
    var R = 150, rc = proj([4, 0, 127]);
    c.beginPath(); c.ellipse(rc[0], rc[1], R * D.k, R * TILT * D.k, 0, 0, 6.2832);
    c.fillStyle = 'rgba(40,45,55,.10)'; c.fill();
    c.lineWidth = D.lw * 0.6; c.strokeStyle = 'rgba(29,27,44,.25)'; c.stroke();
    var ra = s.rotor || 0;
    for (i = 0; i < 4; i++) {
      var b = ra + i * Math.PI / 2, cs = Math.cos(b), sn = Math.sin(b), w = 7;
      // blade in the horizontal plane (local frame, so it spins with the body)
      poly([[4 + cs * 12 - sn * w, sn * 12 + cs * w, 127], [4 + cs * R - sn * w, sn * R + cs * w, 127.5], [4 + cs * R + sn * w, sn * R - cs * w, 127.5], [4 + cs * 12 + sn * w, sn * 12 - cs * w, 127]], '#3a3f47', { lw: 0.5 });
      // trailing ghost blades for speed
      var b2 = b - 0.22, c2 = Math.cos(b2), s2 = Math.sin(b2);
      poly([[4 + c2 * 30, s2 * 30, 127], [4 + c2 * R, s2 * R, 127.5], [4 + cs * R, sn * R, 127.5], [4 + cs * 30, sn * 30, 127]], '#3a3f47', { alpha: 0.18, flat: true, ink: false });
    }
    cylZ(4, 0, 126, 131, 9, '#5b5d63', { n: 8 });
    stud(4, 0, 131, '#5b5d63', 4);
    if (s.dmg > 0.5) scorch([[20, 10, 94, 12]]);
  }

  function boat(s) {
    var t = s.t || 0, near = nearSide(), far = -near, team = s.team;
    var body = '#d4d8dc', dark = '#9aa3ad';
    var bob = Math.sin(t * 3.1) * 1.5;
    D.pz = bob;
    // inflated skirt: rounded loop, three height rings for a puffy look
    function ring(z, k) {
      var pts = [], n = 22;
      for (var i = 0; i < n; i++) {
        var a = i / n * Math.PI * 2, cs = Math.cos(a), sn = Math.sin(a);
        var ex = Math.pow(Math.abs(cs), 0.55) * (cs < 0 ? -1 : 1), ey = Math.pow(Math.abs(sn), 0.55) * (sn < 0 ? -1 : 1);
        pts.push([ex * 124 * k, ey * 66 * k, z]);
      }
      return pts;
    }
    loft([ring(0, 0.9), ring(8, 1), ring(22, 1), ring(28, 0.95)], '#2d2e35', { soft: true });
    // deck
    var deck = function (z, k) { return ring(z, k); };
    loft([deck(28, 0.93), deck(40, 0.9)], body, { soft: true, top: '#e6e9ec' });
    // team stripe along the deck edge
    var c = D.c, i, n = 22;
    c.beginPath();
    var R = ring(34, 0.925);
    var first = true;
    for (i = 0; i < n; i++) {
      var p = R[i];
      if (p[1] * near < 30) { first = true; continue; }
      var q = proj(p);
      if (first) { c.moveTo(q[0], q[1]); first = false; } else c.lineTo(q[0], q[1]);
    }
    c.lineWidth = 6 * D.k; c.strokeStyle = TEAM[team] || TEAM.none; c.stroke();
    // cabin
    taper([0, 76, -40, 40, 40], [4, 64, -36, 36, 74], dark, { ch: 10, cht: 9 });
    poly([[73, -28, 46], [73, 28, 46], [63.5, 26, 68], [63.5, -26, 68]], C.glass, { lw: 0.6 });
    poly([[12, near * 39.5, 50], [56, near * 39.5, 50], [56, near * 36.3, 68], [12, near * 36.3, 68]], C.glass, { lw: 0.6 });
    taper([4, 64, -36, 36, 74], [8, 60, -32, 32, 80], body, { ch: 8 });
    stud(20, far * 14, 80, body); stud(46, far * 14, 80, body); stud(20, near * 14, 80, body); stud(46, near * 14, 80, body);
    headlight(116, near * 30, 38, 5, s.crew); headlight(116, far * 30, 38, 5, false);
    cylZ(52, far * 12, 80, 86, 6, '#3b3f46', { n: 8 });
    cylX(46, 62, far * 12, 92, 7, '#d5dbe8', { n: 10 }, 8);
    var lr = proj([66, near * 39.6, 56]), cc = D.c;
    cc.beginPath(); cc.ellipse(lr[0], lr[1], 9 * D.k * 0.35, 9 * ZK * D.k, 0, 0, 6.2832);
    cc.lineWidth = 5.5 * D.k; cc.strokeStyle = INK; cc.stroke(); cc.lineWidth = 3.5 * D.k; cc.strokeStyle = C.orange; cc.stroke();
    // two big ducted fans at the back (rings + spinning blades)
    [far, near].forEach(function (sd) {
      var fy = sd * 30, fx = -96, fz = 78, r = 30;
      box(fx + 4, fx + 14, fy - 5, fy + 5, 40, fz - r + 4, dark);
      var ringO = circle(16, function (cs, sn) { return [fx, fy + cs * r, fz + sn * r]; });
      var ringO2 = circle(16, function (cs, sn) { return [fx - 18, fy + cs * r, fz + sn * r]; });
      loft([ringO, ringO2], '#3b3f46', { soft: true, caps: false });
      var hub = proj([fx - 9, fy, fz]);
      for (var b = 0; b < 3; b++) {
        var a = (s.rotor || 0) * 2.2 + b * 2.094 + sd;
        var e1 = proj([fx - 9, fy + Math.cos(a) * (r - 4), fz + Math.sin(a) * (r - 4)]);
        c.beginPath(); c.moveTo(hub[0], hub[1]); c.lineTo(e1[0], e1[1]);
        c.lineWidth = 6 * D.k; c.strokeStyle = INK; c.lineCap = 'round'; c.stroke();
        c.lineWidth = 3.5 * D.k; c.strokeStyle = C.orange; c.stroke();
      }
      c.beginPath(); c.arc(hub[0], hub[1], 4 * D.k, 0, 6.2832); c.fillStyle = INK; c.fill();
      // front rim of the duct
      c.beginPath();
      for (var k = 0; k <= 16; k++) { var a2 = k / 16 * Math.PI * 2, q2 = proj([fx, fy + Math.cos(a2) * r, fz + Math.sin(a2) * r]); if (k) c.lineTo(q2[0], q2[1]); else c.moveTo(q2[0], q2[1]); }
      c.lineWidth = D.lw * 1.4; c.strokeStyle = INK; c.stroke();
      c.lineWidth = D.lw * 0.6; c.strokeStyle = '#7d848f'; c.stroke();
    });
    // rudders
    box(-124, -112, far * 30 - 2, far * 30 + 2, 44, 74, TEAM[team] || TEAM.none);
    box(-124, -112, near * 30 - 2, near * 30 + 2, 44, 74, TEAM[team] || TEAM.none);
    flag([0, far * 30, 80], 46, team, t, 0.8);
    D.pz = 0;
    if (s.dmg > 0.5) scorch([[-20, 10, 40, 14], [60, -20, 40, 10]]);
  }

  var MODELS = { tank: tank, jeep: jeep, truck: truck, armour: armour, heli: heli, boat: boat };

  /** Data the game uses (sizes in world units; person = 110 tall). */
  var TYPES = {
    tank:   { id: 'b-vehicle-1', name: 'tank', len: 252, wid: 140, top: 150, seats: 3, hp: 450, speed: 150, gun: 'cannon', pivot: [-10, 0], gunZ: 93, gunLen: 152, exhaust: [-102, -36, 90] },
    truck:  { id: 'b-vehicle-2', name: 'truck', len: 286, wid: 116, top: 124, seats: 6, hp: 260, speed: 240, gun: null, pivot: [0, 0], gunZ: 70, gunLen: 0, exhaust: [60, -46, 114] },
    jeep:   { id: 'b-vehicle-3', name: 'jeep', len: 206, wid: 116, top: 100, seats: 4, hp: 360, speed: 300, gun: 'mg', pivot: [-34, 0], gunZ: 94, gunLen: 64, exhaust: [-96, -30, 24] },
    armour: { id: 'b-vehicle-4', name: 'armoured car', len: 248, wid: 120, top: 110, seats: 4, hp: 380, speed: 230, gun: 'mg', pivot: [6, 0], gunZ: 90, gunLen: 72, exhaust: [-116, -40, 40] },
    heli:   { id: 'b-vehicle-5', name: 'helicopter', len: 330, wid: 90, top: 132, seats: 4, hp: 400, speed: 320, gun: 'mg', pivot: [104, 0], gunZ: 26, gunLen: 36, fly: true, alt: 120, exhaust: [-36, -18, 102] },
    boat:   { id: 'b-vehicle-6', name: 'boat', len: 250, wid: 136, top: 90, seats: 6, hp: 260, speed: 260, gun: null, pivot: [0, 0], gunZ: 60, gunLen: 0, exhaust: [-110, 0, 80], hover: true }
  };
  /** extra colours for brick debris when a vehicle breaks */
  var PALETTE = {
    tank: ['#7d9445', '#56682c', '#35353d', '#b9c0c9'], truck: ['#6f7f55', '#9a9461', '#35353d', '#4f5c3b'],
    jeep: ['#d9b26a', '#a9843f', '#35353d', '#6a4a3a'], armour: ['#6f7d8c', '#4f5b68', '#35353d', '#c3c9d0'],
    heli: ['#5f7a5a', '#425740', '#8fd3ff', '#3a3f47'], boat: ['#d4d8dc', '#2d2e35', '#9aa3ad', '#f08a2e']
  };

  /**
   * draw(ctx, type, s): s = { x, y: screen px of the ground centre; k: px per world unit;
   *   yaw: heading in world radians (0 = east, PI = west); aim: world angle of the gun;
   *   team: 'blue'|'red'|'none'; t: seconds; roll: distance driven (wheels, tracks);
   *   rotor: radians; recoil, flash, hit: 0..1; alt: height above ground; crew: lights on; dmg: 0..1 }
   */
  function draw(c, type, s) {
    var m = MODELS[type];
    if (!m) return;
    D.c = c; D.ox = s.x; D.oy = s.y; D.k = s.k; D.cy = Math.cos(s.yaw || 0); D.sy = Math.sin(s.yaw || 0);
    D.fl = s.hit || 0; D.lw = Math.max(0.9, 2.5 * s.k); D.alt = s.alt || 0;
    unsub();
    c.save();
    try { m(s); } catch (e) { window.VehicleArt.lastError = String(e && e.stack || e); }   // an art bug must never stop the game
    c.restore();
    D.alt = 0; D.pz = 0;
  }
  /** World position (relative to the vehicle's ground centre) of the gun muzzle. */
  function muzzle(type, yaw, aim, alt) {
    var T = TYPES[type];
    if (!T) return { x: 0, y: 0, z: 60 };
    var cy = Math.cos(yaw), sy = Math.sin(yaw), px = T.pivot[0] * cy - T.pivot[1] * sy, py = T.pivot[0] * sy + T.pivot[1] * cy;
    var a = aim;
    if (type === 'heli') { var rel = Math.atan2(Math.sin(aim - yaw), Math.cos(aim - yaw)); a = yaw + Math.max(-0.9, Math.min(0.9, rel)); }
    return { x: px + Math.cos(a) * T.gunLen, y: py + Math.sin(a) * T.gunLen, z: T.gunZ + (alt || 0) };
  }

  var thumbs = {};
  function thumb(type, w, h) {
    w = w || 260; h = h || 170;
    var key = type + w + 'x' + h;
    if (thumbs[key]) return thumbs[key];
    var url = '';
    try {
      var cv = document.createElement('canvas');
      cv.width = w; cv.height = h;
      var c = cv.getContext('2d'), T = TYPES[type];
      var k = Math.min(w * 0.86 / T.len, h * 0.8 / (T.wid * TILT + T.top * ZK + (type === 'heli' ? 20 : 0)));
      var yaw = -0.42;
      var cx = w / 2, cy = h - (T.wid * 0.5 * TILT + 6) * k - 4;
      // soft ground shadow
      c.fillStyle = 'rgba(29,27,44,.18)';
      c.beginPath(); c.ellipse(cx + 8 * k, cy + 2 * k, T.len * 0.5 * k, T.wid * 0.62 * TILT * k, -0.18, 0, 6.2832); c.fill();
      draw(c, type, { x: cx, y: cy, k: k, yaw: yaw, aim: yaw + (type === 'tank' ? 0.5 : 0.3), team: 'none', t: 0.3, roll: 0, rotor: 0.5, crew: false });
      url = cv.toDataURL('image/png');
    } catch (e) { url = ''; }
    thumbs[key] = url;
    return url;
  }

  window.VehicleArt = { TYPES: TYPES, PALETTE: PALETTE, TEAM: TEAM, TILT: TILT, ZK: ZK, draw: draw, muzzle: muzzle, thumb: thumb };
})();
