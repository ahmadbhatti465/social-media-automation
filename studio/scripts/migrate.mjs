#!/usr/bin/env node
/**
 * Versioned, forward-only migrations.
 *
 *   npm run db:migrate
 *
 * - db/schema.sql is the baseline ("0000_baseline"); it is idempotent and is
 *   (re)applied only when its checksum changes, so a fresh DB and an existing
 *   one converge.
 * - db/migrations/NNNN_name.sql run once, in filename order, each in its own
 *   transaction, recorded in app.schema_migrations with a checksum. A
 *   previously-applied file whose contents changed aborts the run.
 * Uses MIGRATION_DATABASE_URL (DDL rights), falling back to DATABASE_URL.
 */
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

function loadEnvFile(file) {
  if (!existsSync(file)) return;
  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith("#") || !t.includes("=")) continue;
    const i = t.indexOf("=");
    const k = t.slice(0, i).trim();
    let v = t.slice(i + 1).trim().replace(/^(['"])(.*)\1$/, "$2");
    if (process.env[k] === undefined) process.env[k] = v;
  }
}
loadEnvFile(join(root, ".env.local"));
loadEnvFile(join(root, "..", ".env"));

const url = process.env.MIGRATION_DATABASE_URL || process.env.DATABASE_URL;
if (!url) {
  console.error("✗ set MIGRATION_DATABASE_URL or DATABASE_URL");
  process.exit(1);
}
const hash = (s) => createHash("sha256").update(s).digest("hex");
// Git may check files out with CRLF on Windows; that is not a change to the migration.
const lf = (s) => s.replace(/\r\n/g, "\n");
const sum = (s) => hash(lf(s));
// Databases migrated before this normalisation may hold the hash of the CRLF form.
const same = (stored, s) => stored === sum(s) || stored === hash(lf(s).replace(/\n/g, "\r\n"));

const client = new pg.Client({ connectionString: url });
try {
  await client.connect();
  await client.query("CREATE SCHEMA IF NOT EXISTS app");
  await client.query("SET search_path = app, public");
  await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
    version text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())`);
  // Advisory lock so two deploys can't migrate concurrently.
  await client.query("SELECT pg_advisory_lock(727274)");

  const applied = new Map((await client.query("SELECT version, checksum FROM schema_migrations")).rows.map((r) => [r.version, r.checksum]));

  const baseline = readFileSync(join(root, "db", "schema.sql"), "utf8");
  if (!same(applied.get("0000_baseline"), baseline)) {
    console.log("→ applying baseline db/schema.sql");
    await client.query("BEGIN");
    await client.query(baseline);
    await client.query(
      `INSERT INTO schema_migrations (version, checksum) VALUES ('0000_baseline', $1)
       ON CONFLICT (version) DO UPDATE SET checksum = $1, applied_at = now()`, [sum(baseline)]);
    await client.query("COMMIT");
  }

  const dir = join(root, "db", "migrations");
  const files = existsSync(dir) ? readdirSync(dir).filter((f) => /^\d{4}_.+\.sql$/.test(f)).sort() : [];
  for (const f of files) {
    const body = readFileSync(join(dir, f), "utf8");
    const prev = applied.get(f);
    if (prev) {
      if (!same(prev, body)) throw new Error(`migration ${f} was modified after being applied`);
      continue;
    }
    console.log(`→ applying ${f}`);
    await client.query("BEGIN");
    try {
      await client.query(body);
      await client.query("INSERT INTO schema_migrations (version, checksum) VALUES ($1,$2)", [f, sum(body)]);
      await client.query("COMMIT");
    } catch (e) {
      await client.query("ROLLBACK");
      throw e;
    }
  }
  console.log("✓ database up to date");
} catch (err) {
  await client.query("ROLLBACK").catch(() => {});
  console.error("✗ migrate failed:", err.message);
  process.exitCode = 1;
} finally {
  await client.query("SELECT pg_advisory_unlock(727274)").catch(() => {});
  await client.end().catch(() => {});
}
