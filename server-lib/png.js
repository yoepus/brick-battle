
/* Pure-JS PNG validation and metadata stripping (no image library).
 *
 * validatePng(buf, {maxBytes, maxDim}) -> { ok:true, png:Buffer, width, height, stripped:[types] }
 *                                       | { ok:false, code }
 * Checks, in order:
 *  - size <= maxBytes; 8-byte PNG signature
 *  - refuses anything that looks like markup anywhere in the bytes (HTML/SVG/script polyglots)
 *  - first chunk is IHDR (length 13), width/height 1..maxDim, legal bit depth / colour type,
 *    compression 0, filter 0, interlace 0|1
 *  - walks every chunk: length fits in the buffer, type is 4 ASCII letters, CRC-32 matches
 *  - ends exactly at IEND (no trailing bytes), IDAT present and contiguous, PLTE rules
 *  - unknown CRITICAL chunks are refused; ancillary chunks are dropped except tRNS/gAMA/sRGB/pHYs
 *  - the concatenated IDAT stream inflates to exactly the size the header promises, and
 *    every scanline filter byte is 0..4
 * The output is the original chunks that were kept, byte for byte (so a clean PNG is
 * re-served identical).
 */
import zlib from "node:zlib";

const SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const KEEP_ANCILLARY = new Set(['tRNS', 'gAMA', 'sRGB', 'pHYs']);
const CRITICAL = new Set(['IHDR', 'PLTE', 'IDAT', 'IEND']);
const COLOR = { 0: { ch: 1, depths: [1, 2, 4, 8, 16] }, 2: { ch: 3, depths: [8, 16] }, 3: { ch: 1, depths: [1, 2, 4, 8] },
  4: { ch: 2, depths: [8, 16] }, 6: { ch: 4, depths: [8, 16] } };
// Markup that must never appear in an image we will serve (case-insensitive ASCII scan).
const MARKUP = [/<\s*(!doctype|html|head|body|script|svg|iframe|object|embed|meta|link|style|form|base|\?xml)/i,
  /javascript:/i, /<\s*\/\s*(script|html|svg)/i];

let CRC_TABLE = null;
function crc32(buf, start, end) {
  if (!CRC_TABLE) {
    CRC_TABLE = new Int32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      CRC_TABLE[n] = c;
    }
  }
  let c = -1;
  for (let i = start; i < end; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}

function bytesPerRow(width, depth, ch) { return Math.ceil((width * depth * ch) / 8); }

// Expected inflated size and the offsets of each scanline's filter byte.
function scanlineLayout(w, h, depth, ch, interlace) {
  const rows = [];   // [offset, rowBytes]
  let off = 0;
  const passes = interlace
    ? [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]]
    : [[0, 0, 1, 1]];
  for (const [x0, y0, dx, dy] of passes) {
    const pw = w > x0 ? Math.ceil((w - x0) / dx) : 0;
    const ph = h > y0 ? Math.ceil((h - y0) / dy) : 0;
    if (!pw || !ph) continue;
    const rb = bytesPerRow(pw, depth, ch);
    for (let y = 0; y < ph; y++) { rows.push(off); off += 1 + rb; }
  }
  return { size: off, rows };
}

function looksLikeMarkup(buf) {
  // latin1 keeps a 1:1 byte/char mapping, so binary noise cannot hide or create matches.
  const s = buf.toString('latin1');
  return MARKUP.some((re) => re.test(s));
}

function validatePng(buf, opts = {}) {
  const maxBytes = opts.maxBytes || 400 * 1024;
  const maxDim = opts.maxDim || 600;
  if (!Buffer.isBuffer(buf) || buf.length < 8 + 25 + 12 + 12) return { ok: false, code: 'not_png' };
  if (buf.length > maxBytes) return { ok: false, code: 'too_big' };
  if (!buf.subarray(0, 8).equals(SIG)) return { ok: false, code: 'not_png' };
  if (looksLikeMarkup(buf)) return { ok: false, code: 'polyglot' };

  let pos = 8;
  let ihdr = null;
  let sawPlte = false, sawIdat = false, idatEnded = false, sawIend = false;
  const keep = [];
  const idat = [];
  const stripped = [];
  let n = 0;
  while (pos < buf.length) {
    if (++n > 10000) return { ok: false, code: 'bad_png' };
    if (pos + 12 > buf.length) return { ok: false, code: 'truncated' };
    const len = buf.readUInt32BE(pos);
    if (len > 0x7fffffff || pos + 12 + len > buf.length) return { ok: false, code: 'truncated' };
    const typeBuf = buf.subarray(pos + 4, pos + 8);
    for (const b of typeBuf) if (!((b >= 65 && b <= 90) || (b >= 97 && b <= 122))) return { ok: false, code: 'bad_png' };
    const type = typeBuf.toString('latin1');
    const dataStart = pos + 8, dataEnd = pos + 8 + len;
    const crc = buf.readUInt32BE(dataEnd);
    if (crc32(buf, pos + 4, dataEnd) !== crc) return { ok: false, code: 'bad_crc' };
    const whole = buf.subarray(pos, dataEnd + 4);
    const data = buf.subarray(dataStart, dataEnd);
    pos = dataEnd + 4;

    if (n === 1 && type !== 'IHDR') return { ok: false, code: 'bad_png' };
    if (type !== 'IDAT' && sawIdat) idatEnded = true;
    switch (type) {
      case 'IHDR': {
        if (n !== 1 || len !== 13) return { ok: false, code: 'bad_png' };
        const w = data.readUInt32BE(0), h = data.readUInt32BE(4);
        const depth = data[8], ct = data[9], comp = data[10], filt = data[11], il = data[12];
        if (!w || !h) return { ok: false, code: 'bad_png' };
        if (w > maxDim || h > maxDim) return { ok: false, code: 'too_large' };
        const c = COLOR[ct];
        if (!c || !c.depths.includes(depth) || comp !== 0 || filt !== 0 || (il !== 0 && il !== 1)) return { ok: false, code: 'bad_png' };
        ihdr = { w, h, depth, ct, ch: c.ch, il };
        keep.push(whole);
        break;
      }
      case 'PLTE':
        if (sawPlte || sawIdat || len === 0 || len % 3 || len > 768 || ihdr.ct === 0 || ihdr.ct === 4) return { ok: false, code: 'bad_png' };
        sawPlte = true; keep.push(whole); break;
      case 'IDAT':
        if (idatEnded) return { ok: false, code: 'bad_png' };      // IDAT chunks must be consecutive
        if (ihdr.ct === 3 && !sawPlte) return { ok: false, code: 'bad_png' };
        sawIdat = true; idat.push(data); keep.push(whole); break;
      case 'IEND':
        if (len !== 0 || !sawIdat) return { ok: false, code: 'bad_png' };
        sawIend = true; keep.push(whole); break;
      default: {
        const critical = (typeBuf[0] & 0x20) === 0;
        if (critical || CRITICAL.has(type)) return { ok: false, code: 'bad_png' };
        if (KEEP_ANCILLARY.has(type)) {
          if (type === 'tRNS' && (sawIdat || len > 256)) return { ok: false, code: 'bad_png' };
          if ((type === 'gAMA' && len !== 4) || (type === 'sRGB' && len !== 1) || (type === 'pHYs' && len !== 9)) return { ok: false, code: 'bad_png' };
          keep.push(whole);
        } else {
          stripped.push(type);
        }
      }
    }
    if (type === 'IEND') break;
  }
  if (!sawIend) return { ok: false, code: 'truncated' };
  if (pos !== buf.length) return { ok: false, code: 'trailing_data' };
  if (!ihdr || !sawIdat) return { ok: false, code: 'bad_png' };

  // Pixel stream must inflate to exactly the promised size.
  const layout = scanlineLayout(ihdr.w, ihdr.h, ihdr.depth, ihdr.ch, ihdr.il);
  let raw;
  try {
    raw = zlib.inflateSync(Buffer.concat(idat), { maxOutputLength: layout.size + 1 });
  } catch (e) {
    return { ok: false, code: 'bad_pixels' };
  }
  if (raw.length !== layout.size) return { ok: false, code: 'bad_pixels' };
  for (const off of layout.rows) if (raw[off] > 4) return { ok: false, code: 'bad_pixels' };

  const out = Buffer.concat([SIG, ...keep]);
  if (looksLikeMarkup(out)) return { ok: false, code: 'polyglot' };
  return { ok: true, png: out, width: ihdr.w, height: ihdr.h, stripped };
}

// Small helpers for tests and fixtures.
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td, 0, td.length));
  return Buffer.concat([len, td, crc]);
}
function makePng(w, h, opts = {}) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const raw = Buffer.alloc(h * (1 + w * 4));
  for (let y = 0; y < h; y++) {
    const r = y * (1 + w * 4);
    raw[r] = 0;
    for (let x = 0; x < w; x++) {
      const o = r + 1 + x * 4;
      raw[o] = (x * 7 + (opts.seed || 0)) & 255; raw[o + 1] = (y * 5) & 255; raw[o + 2] = 120; raw[o + 3] = (x + y) % 3 ? 255 : 0;
    }
  }
  const chunks = [chunk('IHDR', ihdr)];
  for (const [t, d] of opts.before || []) chunks.push(chunk(t, d));
  chunks.push(chunk('IDAT', zlib.deflateSync(raw)));
  for (const [t, d] of opts.after || []) chunks.push(chunk(t, d));
  chunks.push(chunk('IEND', Buffer.alloc(0)));
  return Buffer.concat([SIG, ...chunks]);
}

export { validatePng, crc32, chunk, makePng, SIG };
