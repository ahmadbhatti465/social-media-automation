import type { PoolClient } from "pg";

import { tx } from "../db";

/** Runs a transaction as the platform itself: reaches platform tables, not tenant ones. Never pass tenant input as authority here. */
export const asSystem = <T>(fn: (db: PoolClient) => Promise<T>): Promise<T> =>
  tx(async (db) => {
    await db.query(`SELECT set_config('app.system','on',true)`);
    return fn(db);
  });
