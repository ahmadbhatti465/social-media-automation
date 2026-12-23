#!/usr/bin/env node
/**
 * Who may use the platform console at /admin.
 *
 *   npm run platform:admin -- list
 *   npm run platform:admin -- grant someone@example.com support   (view, support sessions, resolve errors)
 *   npm run platform:admin -- grant someone@example.com admin     (also suspend, requeue, control queues)
 *   npm run platform:admin -- revoke someone@example.com
 *
 * The person must already have an account. Uses MIGRATION_DATABASE_URL: the
 * app's own database role is not allowed to change this table.
 */
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
for (const f of [join(root, ".env.local"), join(root, "..", ".env")]) if (existsSync(f)) process.loadEnvFile(f);

const [cmd, email, level = "support"] = process.argv.slice(2);
const usage = () => { console.error("Usage: npm run platform:admin -- list | grant <email> [support|admin] | revoke <email>"); process.exit(2); };
if (!["list", "grant", "revoke"].includes(cmd) || (cmd !== "list" && !email) || !["support", "admin"].includes(level)) usage();

const url = process.env.MIGRATION_DATABASE_URL || process.env.DATABASE_URL;
if (!url) { console.error("✗ set MIGRATION_DATABASE_URL"); process.exit(1); }
const db = new pg.Client({ connectionString: url.replace(/([?&])schema=[^&]*/g, "$1").replace(/[?&]$/, "") });
try {
  await db.connect();
  await db.query("SET search_path = app, public");
  await db.query("SELECT set_config('app.system','on',false)");
  if (cmd === "list") {
    const { rows } = await db.query("SELECT u.email, p.level, p.created_at FROM platform_admins p JOIN users u ON u.id=p.user_id ORDER BY p.created_at");
    console.table(rows);
  } else {
    const u = (await db.query("SELECT id, email FROM users WHERE lower(email)=lower($1)", [email])).rows[0];
    if (!u) throw new Error(`no account with the email ${email}; ask them to sign up first`);
    await db.query("BEGIN");
    if (cmd === "grant") await db.query("INSERT INTO platform_admins (user_id, level) VALUES ($1,$2) ON CONFLICT (user_id) DO UPDATE SET level=$2", [u.id, level]);
    else await db.query("DELETE FROM platform_admins WHERE user_id=$1", [u.id]);
    await db.query("INSERT INTO platform_audit (admin_email, action, target, meta) VALUES ('(command line)',$1,$2,$3)", [`operator.${cmd}`, u.email, JSON.stringify(cmd === "grant" ? { level } : {})]);
    await db.query("COMMIT");
    console.log(cmd === "grant" ? `✓ ${u.email} can now use /admin as ${level}` : `✓ ${u.email} can no longer use /admin`);
  }
} catch (e) {
  await db.query("ROLLBACK").catch(() => {});
  console.error("✗", e.message);
  process.exitCode = 1;
} finally { await db.end().catch(() => {}); }
