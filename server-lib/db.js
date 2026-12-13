/* The ONE database wrapper. Everything else calls:
 *   db.query(sql, params)  -> { rows, rowCount }
 *   db.tx([[sql, params], ...]) -> [{ rows, rowCount }, ...]   (one transaction, one round trip on Neon)
 * Drivers, picked by DB_DRIVER or by the URL:
 *   neon   - @neondatabase/serverless over HTTP (default for *.neon.tech hosts; what Vercel uses)
 *   pg     - node-postgres Pool (any other postgres:// URL, e.g. a local Postgres)
 *   pglite - @electric-sql/pglite in-process Postgres (URL "pglite:memory" or "pglite:<dir>"; dev + tests)
 * All drivers return int8 as JS numbers (times are stored as epoch milliseconds) and bytea as Buffer. */

const INT8 = 20;
const toNum = (v) => (v === null || v === undefined ? v : Number(v));

function normRow(row) {
  for (const k in row) {
    const v = row[k];
    if (typeof v === 'bigint') row[k] = Number(v);
    else if (v instanceof Uint8Array && !Buffer.isBuffer(v)) row[k] = Buffer.from(v.buffer, v.byteOffset, v.byteLength);
  }
  return row;
}
function norm(r) {
  const rows = (r && r.rows) || [];
  // int8 columns (our epoch-ms times, counts) arrive as strings from pg / Neon: make them numbers
  const int8 = ((r && r.fields) || []).filter((f) => f.dataTypeID === INT8).map((f) => f.name);
  for (const row of rows) { for (const k of int8) if (typeof row[k] === 'string') row[k] = Number(row[k]); normRow(row); }
  return { rows, rowCount: r.rowCount ?? r.affectedRows ?? rows.length };
}

export function pickDriver(cfg) {
  if (cfg.dbDriver === 'neon' || cfg.dbDriver === 'pg' || cfg.dbDriver === 'pglite') return cfg.dbDriver;
  if (/^pglite:/i.test(cfg.dbUrl)) return 'pglite';
  let host = '';
  try { host = new URL(cfg.dbUrl).hostname; } catch (e) { /* not a URL */ }
  return /(\.neon\.tech|\.vercel-storage\.com)$/i.test(host) ? 'neon' : 'pg';
}

async function neonDriver(url) {
  const { neon } = await import('@neondatabase/serverless');
  const sql = neon(url, { fullResults: true });
  // (custom type parsers only apply per query, not inside transactions: norm() converts int8)
  const fix = norm;
  return {
    driver: 'neon',
    async query(text, params = []) { return fix(await sql.query(text, params)); },
    async tx(list) {
      const out = await sql.transaction((t) => list.map(([text, params]) => t.query(text, params || [])), { fullResults: true });
      return out.map(fix);
    },
    async close() { /* HTTP: nothing to close */ }
  };
}

async function pgDriver(url) {
  const pg = (await import('pg')).default;
  const typeCfg = { getTypeParser: (oid, fmt) => (oid === INT8 ? toNum : pg.types.getTypeParser(oid, fmt)) };
  const pool = new pg.Pool({ connectionString: url, max: 3, types: typeCfg });
  return {
    driver: 'pg',
    async query(text, params = []) { return norm(await pool.query(text, params)); },
    async tx(list) {
      const c = await pool.connect();
      try {
        await c.query('BEGIN');
        const out = [];
        for (const [text, params] of list) out.push(norm(await c.query(text, params || [])));
        await c.query('COMMIT');
        return out;
      } catch (e) { try { await c.query('ROLLBACK'); } catch (_) { /* ignore */ } throw e; } finally { c.release(); }
    },
    async close() { await pool.end(); }
  };
}

async function pgliteDriver(url) {
  // The package name is built at run time so Vercel's file tracer never bundles PGlite (dev/test only).
  const name = ['@electric-sql', 'pglite'].join('/');
  const { PGlite } = await import(name);
  const where = url.replace(/^pglite:(\/\/)?/i, '');
  const db = !where || where === 'memory' ? new PGlite() : new PGlite(where);
  await db.waitReady;
  return {
    driver: 'pglite',
    async query(text, params = []) { return norm(await db.query(text, params)); },
    async tx(list) {
      return db.transaction(async (t) => {
        const out = [];
        for (const [text, params] of list) out.push(norm(await t.query(text, params || [])));
        return out;
      });
    },
    async close() { await db.close(); },
    raw: db
  };
}

export async function openDb(cfg) {
  const d = pickDriver(cfg);
  if (d === 'pglite') return pgliteDriver(cfg.dbUrl);
  if (d === 'neon') return neonDriver(cfg.dbUrl);
  return pgDriver(cfg.dbUrl);
}
