import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";

import { hashInviteToken, newInviteToken } from "../lib/members";

const migDir = new URL("../db/migrations/", import.meta.url);
const migrations = readdirSync(migDir).filter((f) => f.endsWith(".sql")).map((f) => readFileSync(new URL(f, migDir), "utf8")).join(String.fromCharCode(10));
const schema = readFileSync(new URL("../db/schema.sql", import.meta.url), "utf8") + String.fromCharCode(10) + migrations;

// Tenant tables that must be protected by row-level security. Add new
// tenant-scoped GaaS tables here so a missing policy fails CI.
const RLS_TABLES = [
  "campaign_goals", "campaign_posts", "agent_steps", "post_metrics", "brand_memory",
  "social_connections", "workspace_settings", "comment_replies",
  "memberships", "invites", "api_keys", "audit_log",
  "subscriptions", "billable_events",
  "agents", "tool_connections", "http_tools", "runs", "run_steps", "approval_requests", "policies",
  "webhook_endpoints", "webhook_deliveries", "agent_versions", "eval_cases", "eval_runs", "eval_results",
  "platform_admins", "support_sessions", "platform_audit", "error_groups", "error_events",
  "workspace_schedules", "contact_consents", "contact_opt_outs", "phone_accounts",
  "lead_forms", "tracked_links", "link_visits", "approval_links", "content_plans",
];

test("every tenant GaaS table has row-level security enabled", () => {
  for (const t of RLS_TABLES) {
    const listed = new RegExp(`'${t}'`).test(schema);
    const direct = new RegExp(`ALTER TABLE ${t} ENABLE ROW LEVEL SECURITY`).test(schema);
    assert.ok(listed || direct, `${t} lacks RLS in schema.sql`);
  }
});

test("audit_log is append-only for the app role", () => {
  assert.match(schema, /REVOKE UPDATE, DELETE, TRUNCATE ON audit_log FROM app/);
});

test("invite tokens are random, and only their hash is stored", () => {
  const a = newInviteToken();
  const b = newInviteToken();
  assert.notEqual(a.token, b.token);
  assert.equal(a.hash, hashInviteToken(a.token));
  assert.notEqual(a.hash, a.token);
  assert.ok(a.token.length >= 43);
});
