/* Small HTTP helpers for plain (req, res) Vercel Node functions: security headers, JSON
 * responses, bounded body reading (works with and without Vercel's request "helpers"),
 * cookies, client IP, CSRF checks. */

export const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com",
  "img-src 'self' data: blob:",
  "media-src 'self' data: blob:",
  "connect-src 'self' blob: data:",
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'"
].join('; ');

export const SECURITY_HEADERS = {
  'Content-Security-Policy': CSP,
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(self), microphone=(), geolocation=(), payment=(), usb=()'
};

export function securityHeaders(res, isHttps) {
  for (const k of Object.keys(SECURITY_HEADERS)) res.setHeader(k, SECURITY_HEADERS[k]);
  if (isHttps) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
}

export class HttpError extends Error {
  constructor(status, code, extra) { super(code); this.status = status; this.code = code; this.extra = extra; }
}

export function sendJson(res, status, obj, headers) {
  const body = Buffer.from(JSON.stringify(obj));
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Length', body.length);
  if (headers) for (const k of Object.keys(headers)) res.setHeader(k, headers[k]);
  res.end(body);
}

export function sendError(res, err) {
  if (err instanceof HttpError) {
    const h = {};
    if (err.extra && err.extra.retryAfter) h['Retry-After'] = String(err.extra.retryAfter);
    sendJson(res, err.status, Object.assign({ error: err.code }, err.extra || {}), h);
  } else {
    console.error('[error]', (err && err.stack) || err);
    sendJson(res, 500, { error: 'server' });
  }
}

function hasHelperBody(req) { return Object.prototype.hasOwnProperty.call(req, 'body'); }

// Reads the whole body, refusing anything larger than `limit` bytes (413) before buffering it.
export function readBody(req, limit) {
  const cl = req.headers['content-length'];
  if (cl !== undefined && Number(cl) > limit) { try { req.resume(); } catch (e) { /* ignore */ } return Promise.reject(new HttpError(413, 'too_big')); }
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0, done = false;
    req.on('data', (c) => {
      if (done) return;
      size += c.length;
      if (size > limit) { done = true; req.resume(); reject(new HttpError(413, 'too_big')); return; }
      chunks.push(c);
    });
    req.on('end', () => { if (!done) { done = true; resolve(Buffer.concat(chunks)); } });
    req.on('error', (e) => { if (!done) { done = true; reject(e); } });
  });
}

export async function readJson(req, limit) {
  if (hasHelperBody(req)) {
    // Vercel helpers: for application/json (the only type checkCsrf lets through) req.body is the
    // already-parsed value, or a getter that throws on invalid JSON.
    const cl = req.headers['content-length'];
    if (cl !== undefined && Number(cl) > limit) throw new HttpError(413, 'too_big');
    let v;
    try { v = req.body; } catch (e) { throw new HttpError(400, 'bad_json'); }
    if (Buffer.isBuffer(v)) { if (!v.length) throw new HttpError(400, 'bad_json'); if (v.length > limit) throw new HttpError(413, 'too_big'); try { return JSON.parse(v.toString('utf8')); } catch (e) { throw new HttpError(400, 'bad_json'); } }
    if (v === undefined || v === '') throw new HttpError(400, 'bad_json');
    if (Buffer.byteLength(JSON.stringify(v)) > limit) throw new HttpError(413, 'too_big');
    return v;
  }
  const buf = await readBody(req, limit);
  if (!buf.length) throw new HttpError(400, 'bad_json');
  try { return JSON.parse(buf.toString('utf8')); } catch (e) { throw new HttpError(400, 'bad_json'); }
}

export function parseCookies(req) {
  const out = Object.create(null);
  const h = req.headers.cookie;
  if (!h || h.length > 8192) return out;
  for (const part of h.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    const k = part.slice(0, i).trim();
    if (!k || k in out) continue;
    let v = part.slice(i + 1).trim();
    try { v = decodeURIComponent(v); } catch (e) { continue; }
    out[k] = v;
  }
  return out;
}

export function cookie(name, value, o) {
  let s = name + '=' + encodeURIComponent(value) + '; Path=' + (o.path || '/') + '; HttpOnly; SameSite=Lax';
  if (o.maxAge !== undefined) s += '; Max-Age=' + o.maxAge;
  if (o.secure) s += '; Secure';
  return s;
}

export function appendCookie(res, c) {
  const prev = res.getHeader('Set-Cookie');
  res.setHeader('Set-Cookie', prev ? [].concat(prev, c) : [c]);
}

// Vercel overwrites these headers with the real client address (a client cannot spoof them),
// and dev/server.mjs does the same from the socket. First entry = the client as Vercel saw it.
export function clientIp(req) {
  for (const h of ['x-vercel-forwarded-for', 'x-real-ip', 'x-forwarded-for']) {
    const v = req.headers[h];
    if (typeof v === 'string' && v.trim()) return v.split(',')[0].trim().slice(0, 64);
  }
  return String((req.socket && req.socket.remoteAddress) || 'unknown').slice(0, 64);
}

export function isHttps(req) {
  if (req.socket && req.socket.encrypted) return true;
  return String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https';
}

// CSRF defence for state-changing requests: custom header + JSON content type + (if sent) same Origin.
export function checkCsrf(req) {
  if (req.headers['x-bb'] !== '1') throw new HttpError(403, 'csrf');
  const ct = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  if (ct !== 'application/json') throw new HttpError(415, 'json_only');
  checkOrigin(req);
}

export function checkOrigin(req) {
  const origin = req.headers.origin;
  if (origin === undefined) return;
  let host;
  try { host = new URL(origin).host; } catch (e) { throw new HttpError(403, 'origin'); }
  const want = req.headers.host || req.headers['x-forwarded-host'];
  if (!want || host.toLowerCase() !== String(want).toLowerCase()) throw new HttpError(403, 'origin');
}
