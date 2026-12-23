import { audit } from "../audit";
import { tx } from "../db";
import { roleRank } from "../rbac";
import { withTenant } from "../tenant";
import { logRunStep } from "./engine";
import { notifyEscalation } from "./notify";
import { enqueueRun } from "./queue";
import { emitEvent } from "../webhooks/service";

export interface PendingApproval {
  id: string; run_id: string; tool: string; risk_tier: string; summary: string; payload: any;
  requested_at: string; expires_at: string | null; agent_name: string;
  required_role: string; reasons: string[]; escalated_at: string | null; requested_by: string; no_self_approval: boolean;
}

export const listPendingApprovals = (clientId: string) =>
  withTenant(clientId, async (db) => (await db.query<PendingApproval>(
    `SELECT a.id, a.run_id, a.tool, a.risk_tier, a.summary, a.payload, a.requested_at, a.expires_at, r.agent_snapshot->>'name' AS agent_name,
            a.required_role, a.reasons, a.escalated_at, a.requested_by, a.no_self_approval
       FROM approval_requests a JOIN runs r ON r.id = a.run_id
      WHERE a.client_id=$1 AND a.status='pending' AND (a.expires_at IS NULL OR a.expires_at > now())
      ORDER BY a.requested_at`, [clientId])).rows);

/** Can this person approve this request? (role + separation of duties). Rejecting only needs approver rank. */
export function canDecide(actor: { id: string; role: string }, req: { required_role: string; requested_by: string; no_self_approval: boolean }, decision: "approved" | "rejected"): string | null {
  if (roleRank(actor.role) < roleRank("approver")) return "Your role cannot decide approvals.";
  if (decision === "approved") {
    if (roleRank(actor.role) < roleRank(req.required_role)) return `This request needs a ${req.required_role} (or higher) to approve.`;
    if (req.no_self_approval && req.requested_by && req.requested_by === actor.id) return "Policy requires a different person to approve a run you started.";
  }
  return null;
}

/** Records a human decision (once) and wakes the run. Returns an error string, or null on success. */
export async function decideApproval(clientId: string, approvalId: string, actor: { id: string; role: string; via?: "api_key" }, decision: "approved" | "rejected", note: string): Promise<string | null> {
  const row = await withTenant(clientId, async (db) => {
    const cur = (await db.query<{ required_role: string; requested_by: string; no_self_approval: boolean }>(
      `SELECT required_role, requested_by, no_self_approval FROM approval_requests
        WHERE id=$1 AND client_id=$2 AND status='pending' AND (expires_at IS NULL OR expires_at > now()) FOR UPDATE`, [approvalId, clientId])).rows[0];
    if (!cur) return { error: "That request was already decided or has expired.", ok: null };
    const why = canDecide(actor, cur, decision);
    if (why) return { error: why, ok: null };
    const r = await db.query<{ run_id: string; tool: string }>(
      `UPDATE approval_requests SET status=$3, decided_by=$4, decided_at=now(), decision_note=$5, decided_via=$6 WHERE id=$1 AND client_id=$2 RETURNING run_id, tool`,
      [approvalId, clientId, decision, actor.via ? null : actor.id, note.slice(0, 500), actor.via ?? "user"]);
    await db.query(`UPDATE runs SET status='RUNNING' WHERE id=$1 AND client_id=$2 AND status='AWAITING_APPROVAL'`, [r.rows[0].run_id, clientId]);
    return { error: null, ok: r.rows[0] };
  });
  if (row.error !== null || !row.ok) {
    if (row.error?.startsWith("This request needs") || row.error?.startsWith("Policy requires")) {
      await audit({ clientId, actor: { type: "user", id: actor.id }, action: "approval.denied_attempt", target: approvalId, meta: { reason: row.error } });
    }
    return row.error ?? "Could not record the decision.";
  }
  const { run_id, tool } = row.ok;
  await logRunStep(clientId, run_id, { kind: "approval", tool, message: `Human ${decision}${note ? `: ${note}` : ""}` });
  await audit({ clientId, actor: { type: actor.via ?? "user", id: actor.id }, action: `approval.${decision}`, target: approvalId, meta: { run: run_id, tool } });
  await emitEvent(clientId, "approval.decided", { approval_id: approvalId, run_id, tool, decision, via: actor.via ?? "user" });
  await enqueueRun(clientId, run_id, { tag: `appr-${approvalId}` });
  return null;
}

/** Expires stale requests and escalates overdue ones, across all tenants. Run from the worker. */
export async function sweepApprovals(): Promise<{ expired: number; escalated: number }> {
  const expired = await tx(async (db) => {
    await db.query(`SELECT set_config('app.system','on',true)`);
    return (await db.query<{ id: string; client_id: string; run_id: string }>(
      `UPDATE approval_requests SET status='expired', decided_at=now(), decision_note='expired'
        WHERE status='pending' AND expires_at IS NOT NULL AND expires_at <= now() RETURNING id, client_id, run_id`)).rows;
  });
  for (const r of expired) {
    await withTenant(r.client_id, (db) => db.query(`UPDATE runs SET status='RUNNING' WHERE id=$1 AND client_id=$2 AND status='AWAITING_APPROVAL'`, [r.run_id, r.client_id]));
    await enqueueRun(r.client_id, r.run_id, { tag: `exp-${r.id}` });
  }
  const escalated = await tx(async (db) => {
    await db.query(`SELECT set_config('app.system','on',true)`);
    return (await db.query<{ id: string; client_id: string; run_id: string; summary: string }>(
      `UPDATE approval_requests SET escalated_at=now()
        WHERE status='pending' AND escalate_at IS NOT NULL AND escalate_at <= now() AND escalated_at IS NULL RETURNING id, client_id, run_id, summary`)).rows;
  });
  for (const e of escalated) {
    await notifyEscalation(e.client_id, e.run_id, e.summary).catch((err) => console.error("[runtime] escalation notify failed", err));
    await audit({ clientId: e.client_id, actor: { type: "system" }, action: "approval.escalated", target: e.id, meta: { run: e.run_id } });
  }
  return { expired: expired.length, escalated: escalated.length };
}
export const expireApprovals = async () => (await sweepApprovals()).expired;
