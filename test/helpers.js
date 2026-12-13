/* Test helpers: the dev server (same routing + Vercel-style helpers as production) in-process on a
 * random port, backed by an in-memory PGlite Postgres, and a tiny HTTP client with its own cookie
 * jar and its own simulated client IP. No network needed. */
import http from 'node:http';
import { createDevServer } from '../dev/server.mjs';

// BB_TEST_DRIVER=neon-mock runs every server through the real Neon HTTP driver against a
// PGlite-backed stand-in for Neon's endpoint (see neon-mock.js). Default: PGlite directly.
const NEON = process.env.BB_TEST_DRIVER === 'neon-mock' ? await (await import('./neon-mock.js')).installNeonMock() : null;
// BB_TEST_DRIVER=pg BB_TEST_PG_URL=postgres://user@host:port/postgres runs every server on a fresh
// database in a real PostgreSQL through node-postgres.
const PG_BASE = process.env.BB_TEST_DRIVER === 'pg' ? process.env.BB_TEST_PG_URL : null;
let pgSeq = 0;
async function freshPgUrl() {
  const pg = (await import('pg')).default;
  const c = new pg.Client({ connectionString: PG_BASE });
  await c.connect();
  const name = 'bbtest_' + process.pid + '_' + (++pgSeq);
  await c.query('DROP DATABASE IF EXISTS ' + name);
  await c.query('CREATE DATABASE ' + name);
  await c.end();
  const u = new URL(PG_BASE); u.pathname = '/' + name;
  return u.toString();
}

let ipSeq = 10;
export function freshIp() { ipSeq++; return '10.0.' + ((ipSeq >> 8) & 255) + '.' + (ipSeq & 255); }

export const BASE_ENV = {
  DATABASE_URL: 'pglite:memory', SESSION_SECRET: 'x'.repeat(48), INVITE_CODES: 'good-code,second-code',
  ADMIN_USER: 'boss', ADMIN_PASSWORD: 'admin-password-123'
};

export async function startServer(env = {}, o = {}) {
  const drv = NEON ? { DATABASE_URL: NEON.url() } : PG_BASE && !o.db ? { DATABASE_URL: await freshPgUrl() } : {};
  const full = Object.assign({}, o.bare ? {} : BASE_ENV, drv, env);
  for (const k of Object.keys(full)) if (full[k] === null) delete full[k];
  const dev = await createDevServer({ env: full, trustForwarded: true, quiet: true, helpers: o.helpers, db: o.db });
  const addr = await dev.listen(0, '127.0.0.1');
  const base = 'http://127.0.0.1:' + addr.port;
  const ctx = dev.handler.ctx;
  return {
    dev, ctx, base, port: addr.port,
    db: () => ctx.db(),
    q: async (sql, params) => { await ctx.ready(); return ctx.db().query(sql, params); },
    client: (c) => new Client(base, c),
    async stop() { await dev.close(); if (!o.keepDb) await ctx.close(); }
  };
}

export class Client {
  constructor(base, o = {}) { this.base = base; this.jar = {}; this.ip = o.ip || freshIp(); this.proto = o.proto || 'http'; }
  cookieHeader() { return Object.entries(this.jar).map(([k, v]) => k + '=' + v).join('; '); }
  // req(method, path, {json, raw, headers, csrf=true, cookies=true})
  req(method, p, o = {}) {
    return new Promise((resolve, reject) => {
      const headers = Object.assign({ 'X-Forwarded-For': this.ip, 'X-Forwarded-Proto': this.proto }, o.headers || {});
      let body = null;
      if (o.json !== undefined) { body = Buffer.from(JSON.stringify(o.json)); headers['Content-Type'] = headers['Content-Type'] || 'application/json'; }
      if (o.raw !== undefined) body = Buffer.isBuffer(o.raw) ? o.raw : Buffer.from(o.raw);
      if (method !== 'GET' && o.csrf !== false && headers['X-BB'] === undefined) headers['X-BB'] = '1';
      if (method !== 'GET' && !body) { body = Buffer.from('{}'); headers['Content-Type'] = headers['Content-Type'] || 'application/json'; }
      const ck = this.cookieHeader();
      if (ck && o.cookies !== false) headers.Cookie = ck;
      if (body) headers['Content-Length'] = body.length;
      const r = http.request(this.base + p, { method, headers }, (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const buf = Buffer.concat(chunks);
          const sc = res.headers['set-cookie'] || [];
          for (const c of sc) {
            const [kv] = c.split(';');
            const i = kv.indexOf('=');
            const k = kv.slice(0, i).trim(), v = kv.slice(i + 1).trim();
            if (/Max-Age=0/i.test(c) || v === '') delete this.jar[k]; else this.jar[k] = v;
          }
          let json = null;
          if (/json/.test(res.headers['content-type'] || '')) { try { json = JSON.parse(buf.toString()); } catch (e) { /* ignore */ } }
          resolve({ status: res.statusCode, headers: res.headers, body: buf, json, setCookie: sc });
        });
      });
      r.on('error', reject);
      if (body) r.write(body);
      r.end();
    });
  }
  get(p, o) { return this.req('GET', p, o); }
  post(p, json, o = {}) { return this.req('POST', p, Object.assign({ json }, o)); }
  put(p, json, o = {}) { return this.req('PUT', p, Object.assign({ json }, o)); }
  del(p, json, o = {}) { return this.req('DELETE', p, Object.assign({ json: json === undefined ? {} : json }, o)); }
  async register(name, password = 'secret1', code = 'good-code') {
    const r = await this.post('/api/register', { name, password, code });
    if (r.status !== 201) throw new Error('register ' + name + ' failed: ' + r.status + ' ' + JSON.stringify(r.json));
    return r.json.user;
  }
}
