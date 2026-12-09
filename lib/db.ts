// Server-only database access. Every request runs inside a transaction that sets the user and business,
// so row-level security (db/migrations/0002_security.sql) limits it to that business.
import postgres from "postgres";

export type Tx = postgres.Sql<Record<string, unknown>>;

const opts = {
  transform: postgres.camel,
  types: {
    // keep SQL `date` values as 'YYYY-MM-DD' strings (no time-zone shifting)
    date: { to: 1082, from: [1082], serialize: (x: string) => x, parse: (x: string) => x },
    numeric: { to: 1700, from: [1700], serialize: (x: number) => String(x), parse: (x: string) => Number(x) },
  },
  max: Number(process.env.DATABASE_POOL_MAX ?? 5),
  prepare: false,           // compatible with Supabase's transaction pooler
  onnotice: () => {},
};

const g = globalThis as unknown as { __sql?: Tx; __adminSql?: Tx };

export function db(): Tx {
  if (!g.__sql) {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error("DATABASE_URL is not set. Copy .env.example to .env.local and fill it in.");
    g.__sql = postgres(url, opts) as unknown as Tx;
  }
  return g.__sql;
}

/** Owner connection for CLI scripts and tests only (bypasses RLS). Never used by web requests. */
export function adminDb(url = process.env.DATABASE_ADMIN_URL ?? process.env.DATABASE_URL): Tx {
  if (!g.__adminSql) {
    if (!url) throw new Error("DATABASE_ADMIN_URL is not set.");
    g.__adminSql = postgres(url, { ...opts, max: 3 }) as unknown as Tx;
  }
  return g.__adminSql;
}

export function makeDb(url: string, max = 3): Tx {
  return postgres(url, { ...opts, max }) as unknown as Tx;
}

export async function withBusiness<T>(sql: Tx, userId: string, businessId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return (await sql.begin(async (tx) => {
    const t = tx as unknown as Tx;
    await t`select set_config('app.user_id', ${userId}, true), set_config('app.business_id', ${businessId}, true)`;
    return fn(t);
  })) as T;
}

export async function withUser<T>(sql: Tx, userId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return (await sql.begin(async (tx) => {
    const t = tx as unknown as Tx;
    await t`select set_config('app.user_id', ${userId}, true)`;
    return fn(t);
  })) as T;
}
