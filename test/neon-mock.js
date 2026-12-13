/* A stand-in for Neon's HTTP SQL endpoint, backed by PGlite, so the REAL @neondatabase/serverless
 * driver path in server-lib/db.js (request building, non-interactive transactions, raw-text result
 * parsing for int8 / bytea / jsonb / bool) runs against real Postgres semantics without a network.
 * It speaks the wire format the driver uses: POST {query, params} or {queries:[...]} with
 * "Neon-Raw-Text-Output" and "Neon-Array-Mode" -> {fields:[{name, dataTypeID}], rows:[[text...]], rowCount, command}
 * (or {results:[...]} for a batch), errors as HTTP 400 {message, code}.
 * Not covered (cannot be without Neon): TLS, auth, the real proxy, pooling, latency. */
import { neonConfig } from '@neondatabase/serverless';

const PGLITE = ['@electric-sql', 'pglite'].join('/');
const RAW_OIDS = [16, 17, 18, 19, 20, 21, 23, 25, 26, 114, 700, 701, 1043, 1082, 1114, 1184, 1700, 2950, 3802];
const raw = Object.fromEntries(RAW_OIDS.map((o) => [o, (v) => v]));
const asText = Object.fromEntries(RAW_OIDS.map((o) => [o, (v) => (v === null || v === undefined ? v : String(v))]));

export async function installNeonMock() {
  const { PGlite } = await import(PGLITE);
  const dbs = new Map();          // connection string -> PGlite (one database per test server)
  async function dbFor(conn) {
    if (!dbs.has(conn)) { const d = new PGlite(); await d.waitReady; dbs.set(conn, d); }
    return dbs.get(conn);
  }
  async function run(t, q) {
    const params = (q.params || []).map((p) => (p === null ? null : String(p)));
    const r = await t.query(q.query, params, { rowMode: 'array', parsers: raw, serializers: asText });
    return { command: 'X', rowCount: r.affectedRows ?? r.rows.length, fields: r.fields.map((f) => ({ name: f.name, dataTypeID: f.dataTypeID })), rows: r.rows };
  }
  neonConfig.fetchFunction = async (url, init) => {
    const body = JSON.parse(init.body);
    const db = await dbFor(init.headers['Neon-Connection-String']);
    try {
      let out;
      if (body.queries) out = { results: await db.transaction(async (t) => { const res = []; for (const q of body.queries) res.push(await run(t, q)); return res; }) };
      else out = await run(db, body);
      return new Response(JSON.stringify(out), { status: 200, headers: { 'content-type': 'application/json' } });
    } catch (e) {
      return new Response(JSON.stringify({ message: e.message, code: e.code }), { status: 400, headers: { 'content-type': 'application/json' } });
    }
  };
  let n = 0;
  return {
    url: () => 'postgres://test:test@ep-mock-' + (++n) + '.eu-central-1.aws.neon.tech/neondb?sslmode=require',
    async close() { for (const d of dbs.values()) await d.close(); dbs.clear(); }
  };
}
