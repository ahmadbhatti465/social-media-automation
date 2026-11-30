import { Pool, type QueryResultRow } from "pg";

const raw = process.env.DATABASE_URL ?? "postgres://n8n:n8n@localhost:5432/n8n";
// Prisma-style ?schema=app is not understood by pg; strip it and set search_path.
const connectionString = raw.replace(/([?&])schema=[^&]*/g, "$1").replace(/[?&]$/, "");

declare global {
  // eslint-disable-next-line no-var
  var __reaPool: Pool | undefined;
}

export const pool =
  global.__reaPool ??
  new Pool({
    connectionString,
    options: "-c search_path=app,public",
    max: 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
  });

if (process.env.NODE_ENV !== "production") global.__reaPool = pool;

export async function sql<T extends QueryResultRow = QueryResultRow>(
  text: string,
  params: unknown[] = [],
) {
  return pool.query<T>(text, params as never[]);
}

export async function one<T extends QueryResultRow = QueryResultRow>(
  text: string,
  params: unknown[] = [],
): Promise<T | null> {
  const res = await pool.query<T>(text, params as never[]);
  return res.rows[0] ?? null;
}

export async function many<T extends QueryResultRow = QueryResultRow>(
  text: string,
  params: unknown[] = [],
): Promise<T[]> {
  const res = await pool.query<T>(text, params as never[]);
  return res.rows;
}

export async function tx<T>(fn: (client: import("pg").PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}
