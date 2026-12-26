import { audit } from "../audit";
import { errorsForWorkspace } from "../ops/errors";
import { asSystem } from "../ops/system";
import { getBillingState } from "../billing/entitlements";
import { tx } from "../db";
import { getCapacity, haltState } from "../runtime/capacity";
import { enqueueRun } from "../runtime/queue";
import { withTenant } from "../tenant";
import { SUPPORT_MINUTES } from "./support";

export type PlatformLevel = "support" | "admin";
export interface Operator { id: string; email: string; level: PlatformLevel }

export const platformLevel = (userId: string): Promise<PlatformLevel | null> =>
  asSystem(async (db) => (await db.query<{ level: PlatformLevel }>(`SELECT level FROM platform_admins WHERE user_id=$1`, [userId])).rows[0]?.level ?? null);

export const levelAllows = (have: PlatformLevel | null, need: PlatformLevel) => have === "admin" || (have === "support" && need === "support");

/**
 * Records an operator action. Unlike the tenant audit helper this throws: an
 * operator action that can't be recorded must not happen, so call it first.
 */
export async function recordPlatform(op: Operator, action: string, i: { target?: string; clientId?: string; meta?: Record<string, unknown> } = {}): Promise<void> {
  await asSystem((db) => db.query(`INSERT INTO platform_audit (admin_id, admin_email, action, target, client_id, meta) VALUES ($1,$2,$3,$4,$5,$6)`,
    [op.id, op.email, action, i.target ?? "", i.clientId ?? null, JSON.stringify(i.meta ?? {})]));
}

export const listPlatformAudit = (limit = 100) =>
  asSystem(async (db) => (await db.query<{ id: string; admin_email: string; action: string; target: string; client_id: string | null; client_name: string | null; meta: Record<string, unknown>; created_at: string }>(
    `SELECT a.id, a.admin_email, a.action, a.target, a.client_id, c.name AS client_name, a.meta, a.created_at
       FROM platform_audit a LEFT JOIN clients c ON c.id = a.client_id ORDER BY a.id DESC LIMIT $1`, [limit])).rows);

// ── workspaces ──────────────────────────────────────────────────────────────

export interface WorkspaceRow {
  id: string; name: string; slug: string; status: string; created_at: string; plan: string; sub_status: string | null; last_login: string | null;
  open_runs: number; runs_24h: number; failed_24h: number; halted: boolean;
}
export const PAGE_SIZE = 25;

export async function listWorkspaces(search: string, page: number): Promise<{ rows: WorkspaceRow[]; more: boolean }> {
  const like = `%${search.trim().replace(/[\\%_]/g, "\\$&")}%`;
  return tx(async (db) => {
    await db.query(`SELECT set_config('app.system','on',true)`);
    const base = (await db.query<WorkspaceRow>(
      `SELECT c.id, c.name, c.slug, c.status, c.created_at, coalesce(s.plan_code, CASE WHEN c.managed THEN 'managed' ELSE 'free' END) AS plan, s.status AS sub_status,
              (SELECT max(u.last_login_at) FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.client_id=c.id) AS last_login
         FROM clients c LEFT JOIN subscriptions s ON s.client_id = c.id
        WHERE $1 = '%%' OR c.name ILIKE $1 OR c.slug ILIKE $1 OR c.id::text = $2 OR EXISTS (SELECT 1 FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.client_id=c.id AND u.email ILIKE $1)
        ORDER BY c.created_at DESC LIMIT $3 OFFSET $4`, [like, search.trim(), PAGE_SIZE + 1, page * PAGE_SIZE])).rows;
    const rows = base.slice(0, PAGE_SIZE);
    // Run data stays behind tenant isolation, so step into each listed workspace in turn.
    for (const r of rows) {
      await db.query(`SELECT set_config('app.client_id',$1,true)`, [r.id]);
      Object.assign(r, (await db.query(
        `SELECT count(*) FILTER (WHERE status IN ('QUEUED','RUNNING','AWAITING_APPROVAL'))::int AS open_runs,
                count(*) FILTER (WHERE created_at > now() - interval '24 hours')::int AS runs_24h,
                count(*) FILTER (WHERE status='FAILED' AND finished_at > now() - interval '24 hours')::int AS failed_24h,
                coalesce((SELECT kill_switch FROM workspace_settings WHERE client_id=$1), false) AS halted
           FROM runs WHERE client_id=$1 AND source='task' AND (status IN ('QUEUED','RUNNING','AWAITING_APPROVAL') OR created_at > now() - interval '24 hours' OR finished_at > now() - interval '24 hours')`, [r.id])).rows[0]);
    }
    return { rows, more: base.length > PAGE_SIZE };
  });
}

export async function getWorkspace(clientId: string) {
  if (!/^[0-9a-f-]{36}$/i.test(clientId)) return null;
  const head = await asSystem(async (db) => {
    const c = (await db.query<{ id: string; name: string; slug: string; status: string; created_at: string }>(`SELECT id, name, slug, status, created_at FROM clients WHERE id=$1`, [clientId])).rows[0];
    if (!c) return null;
    const sessions = (await db.query<{ id: string; email: string; reason: string; created_at: string }>(
      `SELECT s.id, u.email, s.reason, s.created_at FROM support_sessions s JOIN users u ON u.id=s.admin_id WHERE s.client_id=$1 ORDER BY s.created_at DESC LIMIT 5`, [clientId])).rows;
    return { client: c, sessions };
  });
  if (!head) return null;
  const [billing, capacity, halt, errors, detail] = await Promise.all([
    getBillingState(clientId), getCapacity(clientId), haltState(clientId), errorsForWorkspace(clientId),
    withTenant(clientId, async (db) => ({
      members: (await db.query<{ email: string; role: string; last_login_at: string | null }>(
        `SELECT u.email, m.role, u.last_login_at FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.client_id=$1 ORDER BY m.created_at LIMIT 25`, [clientId])).rows,
      // No instructions or results: operators see those only inside a support session, which the customer can see.
      openRuns: (await db.query<{ id: string; status: string; agent: string; created_at: string; last_step: string | null; last_message: string | null; locked: boolean }>(
        `SELECT r.id, r.status, r.agent_snapshot->>'name' AS agent, r.created_at, s.created_at AS last_step, CASE WHEN s.kind='system' THEN s.message END AS last_message, coalesce(r.locked_until > now(), false) AS locked
           FROM runs r LEFT JOIN LATERAL (SELECT created_at, kind, message FROM run_steps WHERE run_id=r.id ORDER BY seq DESC LIMIT 1) s ON true
          WHERE r.client_id=$1 AND r.status IN ('QUEUED','RUNNING','AWAITING_APPROVAL') ORDER BY r.created_at LIMIT 25`, [clientId])).rows,
      failedRuns: (await db.query<{ id: string; error: string; agent: string; finished_at: string }>(
        `SELECT id, error, agent_snapshot->>'name' AS agent, finished_at FROM runs WHERE client_id=$1 AND status='FAILED' AND source='task' ORDER BY finished_at DESC NULLS LAST LIMIT 10`, [clientId])).rows,
      webhooks: (await db.query<{ url: string; enabled: boolean; failed: number; pending: number }>(
        `SELECT e.url, e.enabled, count(d.*) FILTER (WHERE d.status='failed')::int AS failed, count(d.*) FILTER (WHERE d.status='pending')::int AS pending
           FROM webhook_endpoints e LEFT JOIN webhook_deliveries d ON d.endpoint_id=e.id AND d.created_at > now() - interval '7 days' WHERE e.client_id=$1 GROUP BY e.id ORDER BY e.created_at`, [clientId])).rows,
    })),
  ]);
  return { ...head, billing, capacity, halt, errors, ...detail };
}

export async function mustExist(clientId: string): Promise<{ name: string; status: string }> {
  const c = /^[0-9a-f-]{36}$/i.test(clientId) ? await asSystem(async (db) => (await db.query<{ name: string; status: string }>(`SELECT name, status FROM clients WHERE id=$1`, [clientId])).rows[0]) : undefined;
  if (!c) throw new Error("Workspace not found.");
  return c;
}
/** What the customer sees in their own audit log: that the platform did it, not which person. */
export const tell = (clientId: string, action: string, meta: Record<string, unknown> = {}) => audit({ clientId, actor: { type: "system", id: "platform-support" }, action, meta });

/** Stops (or resumes) all agent work and API access. Existing data is untouched. */
export async function setWorkspaceSuspended(op: Operator, clientId: string, suspended: boolean, reason: string): Promise<void> {
  const why = reason.trim();
  if (why.length < 5) throw new Error("Give a reason of at least 5 characters.");
  const c = await mustExist(clientId);
  const to = suspended ? "paused" : "active";
  if (c.status === to) return;
  await recordPlatform(op, suspended ? "workspace.suspend" : "workspace.reactivate", { clientId, target: c.name, meta: { reason: why, from: c.status } });
  await asSystem((db) => db.query(`UPDATE clients SET status=$2 WHERE id=$1`, [clientId, to]));
  await tell(clientId, suspended ? "workspace.suspended" : "workspace.reactivated", { reason: why });
}

/** Puts an open run back on the queue, e.g. after Redis lost its jobs. Harmless if it is already queued: runs are claimed in the database. */
export async function requeueRun(op: Operator, clientId: string, runId: string): Promise<void> {
  await mustExist(clientId);
  if (!/^[0-9a-f-]{36}$/i.test(runId)) throw new Error("Run not found.");
  const open = await withTenant(clientId, async (db) => (await db.query(`SELECT 1 FROM runs WHERE id=$1 AND client_id=$2 AND status IN ('QUEUED','RUNNING')`, [runId, clientId])).rowCount);
  if (!open) throw new Error("Only queued or running runs can be put back on the queue.");
  await recordPlatform(op, "run.requeue", { clientId, target: runId });
  await enqueueRun(clientId, runId, { tag: `support-${Date.now()}` });
}

export async function startSupportSession(op: Operator, clientId: string, reason: string): Promise<string> {
  const why = reason.trim().slice(0, 300);
  if (why.length < 5) throw new Error("Give a reason of at least 5 characters; the customer can see it.");
  const c = await mustExist(clientId);
  await recordPlatform(op, "support.session_start", { clientId, target: c.name, meta: { reason: why, minutes: SUPPORT_MINUTES } });
  const id = await asSystem(async (db) => {
    await db.query(`UPDATE support_sessions SET ended_at=now() WHERE admin_id=$1 AND ended_at IS NULL`, [op.id]);
    return (await db.query<{ id: string }>(
      `INSERT INTO support_sessions (admin_id, client_id, reason, expires_at) VALUES ($1,$2,$3, now() + ($4 || ' minutes')::interval) RETURNING id`, [op.id, clientId, why, String(SUPPORT_MINUTES)])).rows[0].id;
  });
  await tell(clientId, "support.session_start", { reason: why, access: "read-only", minutes: SUPPORT_MINUTES });
  return id;
}

/** Returns the workspace that was being viewed, or null if there was nothing to end. */
export async function endSupportSession(adminId: string, adminEmail: string, sessionId: string): Promise<string | null> {
  if (!/^[0-9a-f-]{36}$/i.test(sessionId)) return null;
  const row = await asSystem(async (db) => (await db.query<{ client_id: string }>(
    `UPDATE support_sessions SET ended_at=now() WHERE id=$1 AND admin_id=$2 AND ended_at IS NULL RETURNING client_id`, [sessionId, adminId])).rows[0]);
  if (!row) return null;
  await recordPlatform({ id: adminId, email: adminEmail, level: "support" }, "support.session_end", { clientId: row.client_id });
  await tell(row.client_id, "support.session_end");
  return row.client_id;
}
