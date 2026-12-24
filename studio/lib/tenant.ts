import type { PoolClient, QueryResult, QueryResultRow } from "pg";
import { tx } from "./db";
import { asSystem } from "./ops/system";

/**
 * Runs `fn` in a transaction with the RLS tenant set. All queries on goal/post/
 * memory/connection tables must go through this so Postgres enforces isolation
 * even if a query forgets its client_id predicate.
 */
export async function withTenant<T>(
  clientId: string,
  fn: (db: PoolClient) => Promise<T>,
): Promise<T> {
  if (!/^[0-9a-f-]{36}$/i.test(clientId)) throw new Error("invalid client id");
  return tx(async (db) => {
    await db.query("SELECT set_config('app.client_id', $1, true)", [clientId]);
    return fn(db);
  });
}

/**
 * Tenant-scoped one-shot query helpers. Each runs in its own short transaction
 * with `app.client_id` set, so RLS is enforced on legacy tables too. They are
 * shadowed as local `one`/`many`/`sql` inside legacy data functions, which lets
 * those bodies stay unchanged while every query gains tenant isolation — and,
 * unlike one big transaction around a whole function, they never hold a
 * connection open across slow AI/render/network calls.
 */
export const tOne = <T extends QueryResultRow = QueryResultRow>(clientId: string, text: string, params: unknown[] = []): Promise<T | null> =>
  withTenant(clientId, async (db) => (await db.query<T>(text, params as never[])).rows[0] ?? null);

export const tMany = <T extends QueryResultRow = QueryResultRow>(clientId: string, text: string, params: unknown[] = []): Promise<T[]> =>
  withTenant(clientId, async (db) => (await db.query<T>(text, params as never[])).rows);

export const tSql = <T extends QueryResultRow = QueryResultRow>(clientId: string, text: string, params: unknown[] = []): Promise<QueryResult<T>> =>
  withTenant(clientId, (db) => db.query<T>(text, params as never[]));

/** System-scoped variants (app.system='on') for cross-tenant webhook/background paths. */
export const sOne = <T extends QueryResultRow = QueryResultRow>(text: string, params: unknown[] = []): Promise<T | null> =>
  asSystem(async (db) => (await db.query<T>(text, params as never[])).rows[0] ?? null);

export const sMany = <T extends QueryResultRow = QueryResultRow>(text: string, params: unknown[] = []): Promise<T[]> =>
  asSystem(async (db) => (await db.query<T>(text, params as never[])).rows);

export const sSql = <T extends QueryResultRow = QueryResultRow>(text: string, params: unknown[] = []): Promise<QueryResult<T>> =>
  asSystem((db) => db.query<T>(text, params as never[]));
