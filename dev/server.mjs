/* Local dev server that behaves like Vercel for this project (no Vercel CLI needed):
 *  - static files from public/ only (vercel.json "outputDirectory"), with vercel.json "rewrites"
 *    and "headers" applied; no directory listing, no dotfiles, no traversal
 *  - /api/* goes to the same catch-all handler as api/index.js
 *  - like Vercel's Node runtime: the request body is pre-read (4.5 MB cap) and exposed through lazy
 *    req.body / req.query / req.cookies "helpers" (turn off with VERCEL_HELPERS=0 to test raw streams),
 *    and x-forwarded-for / x-real-ip / x-vercel-forwarded-for / x-forwarded-proto are OVERWRITTEN
 *    from the socket, so a client cannot spoof its IP (tests pass trustForwarded to simulate IPs).
 *
 * Run: node --env-file-if-exists=.env dev/server.mjs   (npm run dev)   PORT=3000 by default.
 * With DATABASE_URL=pglite:.data/pglite everything runs in-process, nothing to install. */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const VERCEL = JSON.parse(fs.readFileSync(path.join(ROOT, 'vercel.json'), 'utf8'));
const PUBLIC = path.join(ROOT, VERCEL.outputDirectory || 'public');
const BODY_LIMIT = 4.5 * 1024 * 1024;

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.webp': 'image/webp',
  '.json': 'application/json; charset=utf-8', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8',
  '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg'
};

// vercel.json "source" patterns used here: literal paths, "(.*)" groups and ":name*".
function sourceRe(src) {
  const parts = src.split(/(\(\.\*\)|:[A-Za-z]+\*)/);
  return new RegExp('^' + parts.map((x, i) => (i % 2 ? '(.*)' : x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))).join('') + '$');
}
const REWRITES = (VERCEL.rewrites || []).map((r) => ({ re: sourceRe(r.source), dest: r.destination }));
const HEADERS = (VERCEL.headers || []).map((h) => ({ re: sourceRe(h.source), headers: h.headers }));

function applyHeaders(res, pathname) {
  for (const h of HEADERS) if (h.re.test(pathname)) for (const kv of h.headers) res.setHeader(kv.key, kv.value);
}

function serveStatic(req, res, pathname) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return false;
  let rel;
  try { rel = decodeURIComponent(pathname); } catch (e) { return false; }
  for (const r of REWRITES) if (r.re.test(rel)) { rel = r.dest; break; }
  if (rel.includes('\0') || rel.includes('\\')) return false;
  if (rel.endsWith('/')) rel += 'index.html';
  if (rel.split('/').some((seg) => seg.startsWith('.'))) return false;
  const file = path.join(PUBLIC, rel);
  if (!file.startsWith(PUBLIC + path.sep)) return false;
  let st;
  try { st = fs.statSync(file); } catch (e) { return false; }
  if (!st.isFile()) return false;
  const type = TYPES[path.extname(file).toLowerCase()];
  if (!type) return false;
  const etag = '"' + st.size.toString(16) + '-' + Math.floor(st.mtimeMs).toString(16) + '"';
  res.setHeader('ETag', etag);
  if (!res.getHeader('Cache-Control')) res.setHeader('Cache-Control', 'public, max-age=0, must-revalidate');   // Vercel's default
  res.setHeader('Content-Type', type);
  if (req.headers['if-none-match'] === etag) { res.statusCode = 304; res.end(); return true; }
  res.statusCode = 200;
  res.setHeader('Content-Length', st.size);
  if (req.method === 'HEAD') { res.end(); return true; }
  fs.createReadStream(file).on('error', () => res.destroy()).pipe(res);
  return true;
}

function readAll(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = []; let n = 0; let over = false;
    req.on('data', (c) => { n += c.length; if (n > limit) over = true; else chunks.push(c); });
    req.on('end', () => resolve(over ? null : Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

// Vercel Node runtime "helpers": lazy req.query, req.cookies, req.body (JSON getter throws on bad JSON).
async function addHelpers(req) {
  const buf = await readAll(req, BODY_LIMIT);
  if (buf === null) return false;
  const lazy = (name, fn) => {
    let done = false, v;
    Object.defineProperty(req, name, { configurable: true, enumerable: true, get() { if (!done) { v = fn(); done = true; } return v; }, set(x) { v = x; done = true; } });
  };
  lazy('query', () => Object.fromEntries(new URL(req.url, 'http://x').searchParams));
  lazy('cookies', () => Object.fromEntries(String(req.headers.cookie || '').split(';').map((s) => s.trim().split('=')).filter((a) => a[0])));
  lazy('body', () => {
    const ct = req.headers['content-type'];
    if (ct === undefined) return undefined;
    const t = String(ct).split(';')[0].trim().toLowerCase();
    if (t === 'application/json') {
      const s = buf.toString();
      if (!s) return {};
      try { return JSON.parse(s); } catch (e) { const err = new Error('Invalid JSON'); err.statusCode = 400; throw err; }
    }
    if (t === 'application/octet-stream') return buf;
    if (t === 'application/x-www-form-urlencoded') return Object.fromEntries(new URLSearchParams(buf.toString()));
    if (t === 'text/plain') return buf.toString();
    return buf;
  });
  return true;
}

export async function createDevServer(o = {}) {
  const env = o.env || process.env;
  let handler = o.handler;
  if (!handler) {
    const { createHandler } = await import(pathToFileURL(path.join(ROOT, 'server-lib', 'app.js')).href);
    handler = createHandler(env, { db: o.db, quiet: o.quiet });
  }
  const helpers = o.helpers !== undefined ? o.helpers : env.VERCEL_HELPERS !== '0';
  const server = http.createServer(async (req, res) => {
    let url;
    try { url = new URL(req.url, 'http://localhost'); } catch (e) { res.statusCode = 400; return res.end(); }
    const ip = String(req.socket.remoteAddress || '').replace(/^::ffff:/, '');
    if (!o.trustForwarded) {
      req.headers['x-forwarded-for'] = ip; req.headers['x-real-ip'] = ip; req.headers['x-vercel-forwarded-for'] = ip;
      req.headers['x-forwarded-proto'] = 'http';
    } else {
      const xff = String(req.headers['x-forwarded-for'] || ip).split(',')[0].trim();
      req.headers['x-vercel-forwarded-for'] = xff; req.headers['x-real-ip'] = xff;
      if (!req.headers['x-forwarded-proto']) req.headers['x-forwarded-proto'] = 'http';
    }
    applyHeaders(res, url.pathname);
    if (url.pathname.startsWith('/api/')) {
      if (helpers) {
        const ok = await addHelpers(req);
        if (!ok) { res.statusCode = 413; res.setHeader('Content-Type', 'text/plain'); return res.end('FUNCTION_PAYLOAD_TOO_LARGE'); }
      }
      try { await handler(req, res); } catch (e) { console.error(e); if (!res.headersSent) { res.statusCode = 500; res.end(); } }
      return;
    }
    if (serveStatic(req, res, url.pathname)) return;
    res.statusCode = 404;
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.end('The page could not be found (NOT_FOUND)');
  });
  server.headersTimeout = 20000;
  return {
    server, handler,
    listen: (port, host) => new Promise((resolve) => server.listen(port, host, () => resolve(server.address()))),
    close: () => new Promise((resolve) => { server.close(() => resolve()); server.closeAllConnections(); })
  };
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const port = Number(process.env.PORT) || 3000;
  const host = process.env.HOST || '127.0.0.1';
  const dev = await createDevServer({});
  const addr = await dev.listen(port, host);
  console.log('[brick-battle dev] http://' + host + ':' + addr.port + '  (admin: /admin)  db=' + (process.env.DATABASE_URL || process.env.POSTGRES_URL || 'none'));
  const stop = () => { dev.close().then(() => dev.handler.ctx.close()).then(() => process.exit(0)); setTimeout(() => process.exit(0), 3000).unref(); };
  process.on('SIGINT', stop); process.on('SIGTERM', stop);
}
