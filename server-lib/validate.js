/* Shape and size checks for saved documents (ported unchanged from the parked server, plus
 * per-kind totals so a whole list always fits in one Vercel response). */

export const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
export const DOC_MAX = 64 * 1024;
export const SCENE_MAX = 256 * 1024;
export const MAX_FIGURES = 2000;
export const MAX_SCENES = 500;
// NEW on Vercel: a function response is capped at 4.5 MB, so the JSON of all of one player's
// figures (or all scenes) is capped at 3.5 MB. Real armies are a few KB per person.
export const KIND_TOTAL_MAX = 3.5 * 1024 * 1024;
const B64_RE = /^[A-Za-z0-9+/]*={0,2}$/;

function depthOk(v, d) {
  if (d > 32) return false;
  if (v && typeof v === 'object') {
    for (const k of Object.keys(v)) if (!depthOk(v[k], d + 1)) return false;
  }
  return true;
}
export function isObj(v) { return !!v && typeof v === 'object' && !Array.isArray(v); }
export function optStr(v, max) { return v === undefined || v === null || (typeof v === 'string' && v.length <= max); }
function optNum(v, lo, hi) { return v === undefined || v === null || (typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi); }

// Unknown extra fields are allowed (the client evolves), sizes are not.
export function validateDoc(kind, doc) {
  if (!isObj(doc)) return 'bad_doc';
  if (!depthOk(doc, 0)) return 'bad_doc';
  const bytes = Buffer.byteLength(JSON.stringify(doc));
  if (bytes > (kind === 'scenes' ? SCENE_MAX : DOC_MAX)) return 'too_big';
  if (kind === 'figures') {
    if (!optStr(doc.name, 60) || !optStr(doc.team, 16) || (doc.slots !== undefined && doc.slots !== null && !isObj(doc.slots))) return 'bad_doc';
  } else if (kind === 'scenes') {
    if (!optStr(doc.name, 60) || !optStr(doc.terrain, 32) || (doc.units !== undefined && !Array.isArray(doc.units))) return 'bad_doc';
    if (Array.isArray(doc.units) && doc.units.length > 5000) return 'too_big';
  } else if (kind === 'parts') {
    if (!optStr(doc.slot, 20) || !optStr(doc.name, 40) || !optNum(doc.w, 0, 10000) || !optNum(doc.h, 0, 10000)) return 'bad_doc';
  }
  return null;
}

export function decodeB64(s, maxBytes) {
  if (typeof s !== 'string') return null;
  if (s.startsWith('data:image/png;base64,')) s = s.slice(22);
  if (s.length > Math.ceil(maxBytes / 3) * 4 + 4 || s.length % 4 || !B64_RE.test(s)) return null;
  return Buffer.from(s, 'base64');
}
