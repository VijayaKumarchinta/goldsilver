// Database layer.
//
// Cloudflare Workers deploy against D1 (SQLite). The PostgreSQL pool and
// `pg` dependency are dropped so this module has a single, correctly typed
// contract: every caller above writes D1 SQL.

import type { D1Database, D1Result, D1Meta } from "@cloudflare/workers-types";

export type Database = D1Database;

export interface BatchResult {
  results: Array<{ meta: D1Meta & { changes?: number } }>;
}

// --- Generic helpers (D1-only) ---

/** Run one query and release the client.

Usage:
  const row = await first(db, "SELECT ...", param);

db is always a D1Database.
*/
export async function first<T>(
  db: D1Database,
  sql: string,
  ...params: unknown[]
): Promise<T | null> {
  return (db as D1Database).prepare(sql).bind(...params).first<T>();
}

export async function all<T>(
  db: D1Database,
  sql: string,
  ...params: unknown[]
): Promise<T[]> {
  const result = await (db as D1Database).prepare(sql).bind(...params).all<T>();
  return result.results ?? [];
}

export async function run(
  db: D1Database,
  sql: string,
  ...params: unknown[]
): Promise<D1Result> {
  return (db as D1Database).prepare(sql).bind(...params).run();
}

export async function batch(
  db: D1Database,
  statements: Array<{ sql: string; params?: unknown[] } | D1PreparedStatement>,
): Promise<BatchResult> {
  const results: Array<{ meta: D1Meta & { changes?: number } }> = [];
  for (const s of statements) {
    // Accept either a raw {sql, params} shape (caller convenience) or a
    // D1PreparedStatement (the D1 runtime's native type). Narrow with a
    // type predicate on the `sql` property (raw objects have `sql`; D1PreparedStatement
    // has `bind`/`first`/`run`/`all`/`raw` but no `sql` property).
    const isRaw = typeof (s as any).sql === "string";
    const stmt = isRaw ? db.prepare((s as { sql: string }).sql) : (s as D1PreparedStatement);
    const boundParams = isRaw ? (s as { sql: string; params?: unknown[] }).params ?? [] : [];
    const bound = stmt.bind(...boundParams);
    const r = await bound.run();
    results.push({
      meta: {
        changes: r.meta.changes ?? 0,
        last_row_id: r.meta.last_row_id ?? 0,
        changed_db: r.meta.changed_db ?? 0,
        duration: 0,
        size_after: 0,
        rows_read: 0,
        rows_written: 0,
      },
    });
  }
  return { results };
}

/** Two-decimal rounding for display values; matches the old ROUND_HALF_UP. */
export function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

