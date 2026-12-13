/* Automatic migrations. ensureSchema(db) runs db/schema.sql (version 1, idempotent) and then every
 * MIGRATIONS step above the recorded version, each in its own transaction that first takes a
 * Postgres advisory lock, so two cold starts at once cannot race. Callers memoise the promise
 * (once per cold start; see app.js).
 *
 * Adding a change later: append { version: 2, sql: ['ALTER TABLE ... ADD COLUMN IF NOT EXISTS ...'] }.
 * Never renumber or edit a step that has shipped. */
import fs from 'node:fs';

export const MIGRATIONS = [
  // { version: 2, sql: ['ALTER TABLE users ADD COLUMN IF NOT EXISTS avatar text'] },
];
export const LOCK_ID = 7314159;   // arbitrary, constant advisory-lock key for migrations

let SCHEMA_SQL = null;
export function schemaStatements() {
  if (!SCHEMA_SQL) SCHEMA_SQL = fs.readFileSync(new URL('../db/schema.sql', import.meta.url), 'utf8');
  return SCHEMA_SQL
    .split(/;[ \t]*(?:--[^\n]*)?$/m)
    .map((s) => s.replace(/^\s*--[^\n]*$/gm, '').trim())
    .filter(Boolean);
}

export function latestVersion() { return MIGRATIONS.reduce((m, x) => Math.max(m, x.version), 1); }

export async function ensureSchema(db, now = Date.now()) {
  const base = [['SELECT pg_advisory_xact_lock($1)', [LOCK_ID]]];
  for (const s of schemaStatements()) base.push([s, []]);
  base.push(['INSERT INTO schema_version (version, applied_at) VALUES (1, $1) ON CONFLICT (version) DO NOTHING', [now]]);
  await db.tx(base);
  for (const m of MIGRATIONS.slice().sort((a, b) => a.version - b.version)) {
    const steps = [['SELECT pg_advisory_xact_lock($1)', [LOCK_ID]]];
    // each step re-checks the version under the lock: a step that already ran is a no-op
    const done = await db.query('SELECT 1 FROM schema_version WHERE version = $1', [m.version]);
    if (done.rows.length) continue;
    for (const s of m.sql) steps.push([s, []]);
    steps.push(['INSERT INTO schema_version (version, applied_at) VALUES ($1, $2)', [m.version, now]]);
    try { await db.tx(steps); } catch (e) {
      // another instance applied it between our check and our lock: fine if the row now exists
      const again = await db.query('SELECT 1 FROM schema_version WHERE version = $1', [m.version]);
      if (!again.rows.length) throw e;
    }
  }
  const r = await db.query('SELECT max(version) AS v FROM schema_version');
  return Number(r.rows[0].v) || 0;
}
