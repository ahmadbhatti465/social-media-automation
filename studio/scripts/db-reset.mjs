#!/usr/bin/env node
/**
 * Rebuilds the app schema from scratch and loads base seed (+ demo data).
 *
 *   npm run db:reset          schema + seed + demo
 *   npm run db:reset -- --no-demo
 *
 * Uses MIGRATION_DATABASE_URL (DDL rights), falling back to DATABASE_URL.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");

const url =
  process.env.MIGRATION_DATABASE_URL ||
  process.env.DATABASE_URL ||
  "postgres://n8n:n8n_local_dev@localhost:5432/n8n";

const withDemo = !process.argv.includes("--no-demo");
const client = new pg.Client({ connectionString: url });

function load(name) {
  return readFileSync(join(root, "db", name), "utf8");
}

try {
  await client.connect();
  console.log("→ dropping schema app");
  await client.query("DROP SCHEMA IF EXISTS app CASCADE");
  console.log("→ creating schema app");
  await client.query("CREATE SCHEMA app");
  console.log("→ applying db/schema.sql");
  await client.query(load("schema.sql"));
  console.log("→ applying db/seed.sql");
  await client.query(load("seed.sql"));
  if (withDemo) {
    console.log("→ applying db/demo.sql");
    await client.query(load("demo.sql"));
  }
  const { rows } = await client.query(
    `SELECT
       (SELECT count(*) FROM app.clients) AS clients,
       (SELECT count(*) FROM app.users) AS users,
       (SELECT count(*) FROM app.content_items) AS content,
       (SELECT count(*) FROM app.leads) AS leads`,
  );
  console.log("✓ database ready", rows[0]);
} catch (err) {
  console.error("✗ db:reset failed");
  console.error(err.message);
  process.exitCode = 1;
} finally {
  await client.end().catch(() => {});
}
