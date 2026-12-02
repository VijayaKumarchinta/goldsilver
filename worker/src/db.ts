// Database abstraction layer.
//
// Supports both D1 (SQLite) for Cloudflare Workers and PostgreSQL for
// traditional deployments. The interface is stable; switching the backing
// database is a configuration change, not a code change.
//
// Call patterns:
//   first(db, sql, ...params)   -> one row or null
//   all(db, sql, ...params)     -> array of rows
//   run(db, sql, ...params)     -> execute, return meta
//   batch(db, statements)       -> execute many, return results

import type { D1Database, D1Result, D1Meta } from "@cloudflare/workers-types";

export type Database = D1Database | Pool;

export interface PreparedStatement {
  bind(...params: unknown[]): PreparedStatement;
  first<T>(): Promise<T | null>;
  all<T>(): Promise<{ results: T[] }>;
  run(): Promise<D1Result>;
}

export interface BatchResult {
  results: Array<{ meta: D1Meta & { changes?: number } }>;
}

// --- D1 shim (keeps existing call sites working) ---

function d1Prepare(db: D1Database, sql: string): PreparedStatement {
  return {
    bind: (...params: unknown[]) => {
      const stmt = db.prepare(sql);
      return params.length ? stmt.bind(...params) : stmt;
    },
    first: <T>(): Promise<T | null> => db.prepare(sql).bind().first<T>(),
    all: <T>(): Promise<{ results: T[] }> => db.prepare(sql).bind().all<T>(),
    run: () => db.prepare(sql).bind().run(),
  };
}

// --- PostgreSQL pool ---

let _pool: Pool | null = null;
let _poolLock = false;

/** Get or create the global connection pool. Lazy, thread-safe-ish. */
export function getPool(dsn?: string): Pool {
  if (_pool) return _pool;
  if (dsn) _pool = new Pool(dsn);
  return _pool!;
}

export function closePool(): void {
  _pool?.end();
  _pool = null;
}

export function setPool(pool: Pool): void {
  _pool = pool;
}

/** PostgreSQL connection pool for use outside Cloudflare Workers.

Usage:
  const pool = new Pool(process.env.DATABASE_URL!);
  setPool(pool);
  // Then pass pool to first/all/run/batch everywhere, or use withDb().

The pool is a singleton per process; callers borrow a connection per query
and release it on close. No ORM, no migration runner here — that stays in
the deployment tooling.
*/
export class Pool {
  private dsn: string;
  private clients: Set<PoolClient> = new Set();
  private idle: PoolClient[] = [];
  private min: number;
  private max: number;

  constructor(dsn: string, options?: { min?: number; max?: number }) {
    this.dsn = dsn;
    this.min = options?.min ?? 1;
    this.max = options?.max ?? 10;
    // Pre-warm to min so the first requests are not blocked on connect.
    for (let i = 0; i < this.min; i += 1) this.ensureIdle();
  }

  private async ensureIdle(): Promise<void> {
    if (this.idle.length >= this.min) return;
    if (this.clients.size >= this.max) return;
    this.idle.push(await this.connect());
  }

  private async connect(): Promise<PoolClient> {
    const pg = await import("pg");
    const pgClient = new pg.Client(this.dsn);
    await pgClient.connect();
    const client = new PoolClient(this, pgClient);
    this.clients.add(client);
    return client;
  }

  /** Borrow a connection. Blocks briefly if the pool is at capacity. */
  async acquire(): Promise<Client> {
    await this.ensureIdle();
    if (this.idle.length > 0) return this.idle.pop()!;
    // All connections are busy; wait for one to be released.
    return new Promise<Client>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("pool_wait_timeout")), 30_000);
      const check = () => {
        clearTimeout(timer);
        if (this.idle.length > 0) resolve(this.idle.pop()!);
        else setTimeout(check, 50);
      };
      check();
    });
  }

  /** Return a connection to the idle set. */
  release(client: PoolClient): void {
    if (client.closed) {
      this.clients.delete(client);
      this.ensureIdle();
      return;
    }
    this.idle.push(client);
  }

  async end(): Promise<void> {
    for (const c of this.clients) {
      try { await c.pgClient.end(); } catch { /* already closed */ }
    }
    this.clients.clear();
    this.idle.length = 0;
  }
}

/** A PostgreSQL client borrowed from the pool.

Wraps `pg.Client` so every call site uses the same `prepare`/`run` surface
as D1. `close()` returns the client to the pool instead of disconnecting.
*/
export class PoolClient {
  private pool: Pool;
  private pgClient: any;
  private released = false;

  constructor(pool: Pool, pgClient: any) {
    this.pool = pool;
    this.pgClient = pgClient;
  }

  get closed(): boolean {
    return !this.pgClient || this.pgClient.closed;
  }

  async prepare(sql: string): Promise<PreparedStatement> {
    const client = this.pgClient;
    return {
      bind: (..._params: unknown[]) => {
        // For D1 compatibility: bind returns a new prepared statement
        return this.prepare(sql) as unknown as PreparedStatement;
      },
      first: async <T>(): Promise<T | null> => {
        const r = await client.query(sql);
        return (r.rows[0] ?? null) as T;
      },
      all: async <T>(): Promise<{ results: T[] }> => {
        const r = await client.query(sql);
        return { results: r.rows as T[] };
      },
      run: async (): Promise<D1Result> => {
        const r = await client.query(sql);
        return {
          meta: {
            changes: r.rowCount ?? 0,
            duration: 0,
            size_after: 0,
            rows_read: 0,
            rows_written: 0,
          } as D1Meta,
        };
      },
    };
  }

  async query(sql: string, params?: unknown[]): Promise<{ rows: any[]; rowCount?: number }> {
    return this.pgClient.query(sql, params);
  }

  close(): void {
    if (this.released) return;
    this.released = true;
    this.pool.release(this);
    this.pgClient = null;
  }
}

// --- Generic helpers (work with both D1Database and Pool) ---

/** Run one query and release the client.

Usage:
  const row = await first(db, "SELECT ...", param);

For D1, db is the D1Database. For PostgreSQL, db is the Pool — we acquire
a client, run, and release it automatically.
*/
export async function first<T>(
  db: Database,
  sql: string,
  ...params: unknown[]
): Promise<T | null> {
  if ("prepare" in db && typeof (db as D1Database).prepare === "function") {
    return (db as D1Database).prepare(sql).bind(...params).first<T>();
  }
  // PostgreSQL: acquire, query, release.
  const pool = db as Pool;
  const client = await pool.acquire();
  try {
    const stmt = await client.prepare(sql);
    const result = params.length ? stmt.bind(...params) : stmt;
    return result.first<T>();
  } finally {
    client.close();
  }
}

export async function all<T>(
  db: Database,
  sql: string,
  ...params: unknown[]
): Promise<T[]> {
  if ("prepare" in db && typeof (db as D1Database).prepare === "function") {
    const result = await (db as D1Database).prepare(sql).bind(...params).all<T>();
    return result.results ?? [];
  }
  const pool = db as Pool;
  const client = await pool.acquire();
  try {
    const stmt = await client.prepare(sql);
    const result = params.length ? stmt.bind(...params) : stmt;
    return (await result.all<T>()).results ?? [];
  } finally {
    client.close();
  }
}

export async function run(
  db: Database,
  sql: string,
  ...params: unknown[]
): Promise<D1Result> {
  if ("prepare" in db && typeof (db as D1Database).prepare === "function") {
    return (db as D1Database).prepare(sql).bind(...params).run();
  }
  const pool = db as Pool;
  const client = await pool.acquire();
  try {
    const stmt = await client.prepare(sql);
    const result = params.length ? stmt.bind(...params) : stmt;
    return result.run();
  } finally {
    client.close();
  }
}

export async function batch(
  db: Database,
  statements: Array<{ sql: string; params?: unknown[] }>,
): Promise<BatchResult> {
  if ("batch" in db && typeof (db as D1Database).batch === "function") {
    return (db as D1Database).batch(
      statements.map((s) => (db as D1Database).prepare(s.sql).bind(...(s.params ?? []))),
    ) as unknown as Promise<BatchResult>;
  }
  // PostgreSQL: each statement in its own query, all on one client.
  const pool = db as Pool;
  const client = await pool.acquire();
  try {
    const results = [];
    for (const s of statements) {
      const r = s.params?.length
        ? await client.pgClient.query(s.sql, s.params)
        : await client.pgClient.query(s.sql);
      results.push({ meta: { changes: r.rowCount ?? 0, duration: 0, size_after: 0, rows_read: 0, rows_written: 0 } });
    }
    return { results };
  } finally {
    client.close();
  }
}

/** Two-decimal rounding for display values; matches the old ROUND_HALF_UP. */
export function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

