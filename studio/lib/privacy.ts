import { audit } from "./audit";
import { one, tx } from "./db";
import { withTenant } from "./tenant";

const MAX_ROWS = 50_000;

/** Everything we hold for a workspace, minus secrets (password hashes, key hashes, tokens, signing secrets). */
export async function exportWorkspace(clientId: string): Promise<Record<string, unknown>> {
  const q = (db: import("pg").PoolClient, text: string) => db.query(`${text} LIMIT ${MAX_ROWS}`, [clientId]).then((r) => r.rows);
  const out = await withTenant(clientId, async (db) => ({
    members: await q(db, `SELECT u.email, u.name, m.role, u.last_login_at, m.created_at FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.client_id=$1`),
    agents: await q(db, `SELECT * FROM agents WHERE client_id=$1`),
    agent_versions: await q(db, `SELECT agent_id, version, snapshot, created_at FROM agent_versions WHERE client_id=$1`),
    eval_cases: await q(db, `SELECT * FROM eval_cases WHERE client_id=$1`),
    eval_runs: await q(db, `SELECT * FROM eval_runs WHERE client_id=$1`),
    eval_results: await q(db, `SELECT * FROM eval_results WHERE client_id=$1`),
    policies: await q(db, `SELECT * FROM policies WHERE client_id=$1`),
    runs: await q(db, `SELECT * FROM runs WHERE client_id=$1 ORDER BY created_at`),
    run_steps: await q(db, `SELECT * FROM run_steps WHERE client_id=$1 ORDER BY seq`),
    approvals: await q(db, `SELECT * FROM approval_requests WHERE client_id=$1`),
    http_tools: await q(db, `SELECT * FROM http_tools WHERE client_id=$1`),
    connections: await q(db, `SELECT id, name, base_url, allowed_hosts, auth_type, created_at FROM tool_connections WHERE client_id=$1`),
    webhook_endpoints: await q(db, `SELECT id, url, events, description, enabled, created_at FROM webhook_endpoints WHERE client_id=$1`),
    api_keys: await q(db, `SELECT id, name, prefix, scopes, created_at, last_used_at, revoked_at FROM api_keys WHERE client_id=$1`),
    billable_events: await q(db, `SELECT * FROM billable_events WHERE client_id=$1`),
    audit_log: await q(db, `SELECT * FROM audit_log WHERE client_id=$1 ORDER BY id`),
    campaign_goals: await q(db, `SELECT * FROM campaign_goals WHERE client_id=$1`),
    campaign_posts: await q(db, `SELECT * FROM campaign_posts WHERE client_id=$1`),
    brand_memory: await q(db, `SELECT id, kind, text, created_at FROM brand_memory WHERE client_id=$1`),
  }));
  const client = await one(`SELECT id, slug, name, timezone, status, created_at FROM clients WHERE id=$1`, [clientId]);
  return { exported_at: new Date().toISOString(), workspace: client, ...out };
}

/**
 * Permanently deletes the workspace and (via cascades) every row it owns.
 * Refuses while a paid Stripe subscription is live so billing can't be orphaned.
 */
export async function deleteWorkspace(clientId: string, userId: string, confirm: string): Promise<void> {
  const c = await one<{ name: string }>(`SELECT name FROM clients WHERE id=$1`, [clientId]);
  if (!c) throw new Error("Workspace not found.");
  if (confirm.trim() !== c.name) throw new Error("Type the workspace name exactly to confirm.");
  const sub = await withTenant(clientId, async (db) => (await db.query<{ status: string; stripe_subscription_id: string | null }>(`SELECT status, stripe_subscription_id FROM subscriptions WHERE client_id=$1`, [clientId])).rows[0]);
  if (sub?.stripe_subscription_id && ["active", "trialing", "past_due"].includes(sub.status)) throw new Error("Cancel your subscription in Billing first, then delete the workspace.");
  console.warn(`[privacy] deleting workspace ${clientId} requested by ${userId}`);
  await audit({ clientId, actor: { type: "user", id: userId }, action: "workspace.delete" }); // gone with the cascade; the console line above is the durable trace
  await tx(async (db) => { await db.query(`DELETE FROM clients WHERE id=$1`, [clientId]); });
}
