import type { PoolClient } from "pg";
import { tx } from "./db";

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
