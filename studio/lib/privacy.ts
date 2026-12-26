import { audit } from "./audit";
import { one, tx } from "./db";
import { deleteObject } from "./storage";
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
    workspace_schedules: await q(db, `SELECT * FROM workspace_schedules WHERE client_id=$1`),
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
    // Audit M6: the legacy real-estate pipelines hold most of a workspace's
    // personal data; a complete (GDPR) export must include them.
    leads: await q(db, `SELECT * FROM leads WHERE client_id=$1 ORDER BY created_at`),
    contact_consents: await q(db, `SELECT * FROM contact_consents WHERE client_id=$1 ORDER BY given_at`),
    contact_opt_outs: await q(db, `SELECT * FROM contact_opt_outs WHERE client_id=$1`),
    phone_accounts: await q(db, `SELECT account_sid, phone_number, handoff_number, created_at FROM phone_accounts WHERE client_id=$1`),
    lead_forms: await q(db, `SELECT * FROM lead_forms WHERE client_id=$1`),
    tracked_links: await q(db, `SELECT * FROM tracked_links WHERE client_id=$1`),
    link_visits: await q(db, `SELECT * FROM link_visits WHERE client_id=$1`),
    content_plan: await q(db, `SELECT * FROM content_plans WHERE client_id=$1`),
    approval_links: await q(db, `SELECT id, goal_id, name, email, created_at, sent_at, expires_at, revoked_at, finished_at FROM approval_links WHERE client_id=$1`),
    lead_events: await q(db, `SELECT e.* FROM lead_events e JOIN leads l ON l.id=e.lead_id WHERE l.client_id=$1`),
    appointments: await q(db, `SELECT a.* FROM appointments a JOIN leads l ON l.id=a.lead_id WHERE l.client_id=$1`),
    calls: await q(db, `SELECT c.* FROM calls c JOIN leads l ON l.id=c.lead_id WHERE l.client_id=$1`),
    conversations: await q(db, `SELECT c.* FROM conversations c JOIN leads l ON l.id=c.lead_id WHERE l.client_id=$1`),
    content_items: await q(db, `SELECT * FROM content_items WHERE client_id=$1 ORDER BY created_at`),
    listings: await q(db, `SELECT * FROM listings WHERE client_id=$1`),
    listing_kits: await q(db, `SELECT k.* FROM listing_kits k JOIN listings li ON li.id=k.listing_id WHERE li.client_id=$1`),
    properties: await q(db, `SELECT * FROM properties WHERE client_id=$1`),
    media_assets: await q(db, `SELECT * FROM media_assets WHERE client_id=$1`),
    cost_ledger: await q(db, `SELECT * FROM cost_ledger WHERE client_id=$1`),
    social_accounts: await q(db, `SELECT id, platform, handle, status, created_at FROM social_accounts WHERE client_id=$1`),
    database_contacts: await q(db, `SELECT * FROM database_contacts WHERE client_id=$1`),
    lead_magnets: await q(db, `SELECT * FROM lead_magnets WHERE client_id=$1`),
    farm_areas: await q(db, `SELECT * FROM farm_areas WHERE client_id=$1`),
    reviews: await q(db, `SELECT * FROM reviews WHERE client_id=$1`),
    competitors: await q(db, `SELECT * FROM competitors WHERE client_id=$1`),
    competitor_posts: await q(db, `SELECT p.* FROM competitor_posts p JOIN competitors co ON co.id=p.competitor_id WHERE co.client_id=$1`),
    competitor_reports: await q(db, `SELECT * FROM competitor_reports WHERE client_id=$1`),
  }));
  const client = await one(`SELECT id, slug, name, timezone, country, currency, content_language, industry, status, created_at FROM clients WHERE id=$1`, [clientId]);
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

  // Audit M6: the DB rows cascade-delete, but the stored media files do not.
  // Remove them first (best-effort) so deletion leaves nothing behind. Keys are
  // gathered while the rows still exist.
  const keys = await withTenant(clientId, async (db) => (await db.query<{ storage_key: string }>(
    `SELECT storage_key FROM media_assets WHERE client_id=$1 AND storage_key <> ''`, [clientId])).rows.map((r) => r.storage_key));
  let purged = 0;
  for (const key of keys) {
    try { await deleteObject(key); purged += 1; } catch (e) { console.error("[privacy] media delete failed", key, e); }
  }
  console.warn(`[privacy] purged ${purged}/${keys.length} media objects for ${clientId}`);

  await audit({ clientId, actor: { type: "user", id: userId }, action: "workspace.delete" }); // gone with the cascade; the console line above is the durable trace
  await tx(async (db) => {
    await db.query(`SELECT set_config('app.system','on',true)`);
    // Logins go with their workspace, so people who also work elsewhere are moved there first.
    await db.query(
      `UPDATE users u SET client_id=o.client_id, role=o.role
         FROM (SELECT DISTINCT ON (user_id) user_id, client_id, role FROM memberships WHERE client_id <> $1 ORDER BY user_id, created_at) o
        WHERE u.id=o.user_id AND u.client_id=$1`, [clientId]);
    await db.query(`DELETE FROM clients WHERE id=$1`, [clientId]);
  });
}
