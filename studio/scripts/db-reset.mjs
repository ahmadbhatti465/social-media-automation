#!/usr/bin/env node
/**
 * Rebuilds the app schema from scratch and loads base seed (+ demo data).
 *
 *   npm run db:reset          schema + seed + demo
 *   npm run db:reset -- --no-demo
 *
 * Uses MIGRATION_DATABASE_URL (DDL rights), falling back to DATABASE_URL.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");

// `npm run db:reset` is a plain Node process; it does not get Next's env
// loading. Read studio/.env.local first, then the repo .env. Existing
// process env wins so CI can override either file.
function loadEnvFile(file) {
  if (!existsSync(file)) return;
  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const idx = trimmed.indexOf("=");
    if (idx < 1) continue;
    const key = trimmed.slice(0, idx).trim();
    let value = trimmed.slice(idx + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) process.env[key] = value;
  }
}

loadEnvFile(join(root, ".env.local"));
loadEnvFile(join(root, "..", ".env"));

const url =
  process.env.MIGRATION_DATABASE_URL ||
  process.env.DATABASE_URL ||
  "postgres://n8n:n8n_local_dev@localhost:5432/n8n";

// Audit L4: db:reset DROPS and recreates the schema — never let that (or demo
// data) run against a production database by accident. Reset in production needs
// an explicit --force, and demo data is never loaded there.
const isProd = process.env.NODE_ENV === "production";
if (isProd && !process.argv.includes("--force")) {
  console.error("Refusing to reset the database with NODE_ENV=production. Pass --force only if you are certain.");
  process.exit(1);
}
const withDemo = !process.argv.includes("--no-demo") && !isProd;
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
  // The app role owns nothing here; grant it back after the drop.
  await client.query(`
    DO $$
    BEGIN
      IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'app') THEN
        GRANT USAGE, CREATE ON SCHEMA app TO app;
        ALTER DEFAULT PRIVILEGES IN SCHEMA app GRANT ALL ON TABLES TO app;
        ALTER DEFAULT PRIVILEGES IN SCHEMA app GRANT ALL ON SEQUENCES TO app;
      END IF;
    END
    $$;
  `);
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
