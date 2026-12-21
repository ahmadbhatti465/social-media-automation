import { audit } from "../audit";
import { tx } from "../db";
import { withTenant } from "../tenant";
import { logRunStep } from "./engine";
import { enqueueRun } from "./queue";

export interface PendingApproval {
  id: string; run_id: string; tool: string; risk_tier: string; summary: string; payload: any;
  requested_at: string; expires_at: string | null; agent_name: string;
}

export const listPendingApprovals = (clientId: string) =>
  withTenant(clientId, async (db) => (await db.query<PendingApproval>(
    `SELECT a.id, a.run_id, a.tool, a.risk_tier, a.summary, a.payload, a.requested_at, a.expires_at, r.agent_snapshot->>'name' AS agent_name
       FROM approval_requests a JOIN runs r ON r.id = a.run_id
      WHERE a.client_id=$1 AND a.status='pending' AND (a.expires_at IS NULL OR a.expires_at > now())
      ORDER BY a.requested_at`, [clientId])).rows);

/** Records a human decision (once) and wakes the run. */
export async function decideApproval(clientId: string, approvalId: string, actor: { id: string }, decision: "approved" | "rejected", note: string): Promise<boolean> {
  const row = await withTenant(clientId, async (db) => {
    const r = await db.query<{ run_id: string; tool: string }>(
      `UPDATE approval_requests SET status=$3, decided_by=$4, decided_at=now(), decision_note=$5
        WHERE id=$1 AND client_id=$2 AND status='pending' AND (expires_at IS NULL OR expires_at > now())
        RETURNING run_id, tool`, [approvalId, clientId, decision, actor.id, note.slice(0, 500)]);
    if (r.rows[0]) await db.query(`UPDATE runs SET status='RUNNING' WHERE id=$1 AND client_id=$2 AND status='AWAITING_APPROVAL'`, [r.rows[0].run_id, clientId]);
    return r.rows[0];
  });
  if (!row) return false;
  await logRunStep(clientId, row.run_id, { kind: "approval", tool: row.tool, message: `Human ${decision}${note ? `: ${note}` : ""}` });
  await audit({ clientId, actor: { type: "user", id: actor.id }, action: `approval.${decision}`, target: approvalId, meta: { run: row.run_id, tool: row.tool } });
  await enqueueRun(clientId, row.run_id, { tag: `appr-${approvalId}` });
  return true;
}

/** Expires stale requests across all tenants and wakes their runs. Run from the worker. */
export async function expireApprovals(): Promise<number> {
  const rows = await tx(async (db) => {
    await db.query(`SELECT set_config('app.system','on',true)`);
    return (await db.query<{ id: string; client_id: string; run_id: string }>(
      `UPDATE approval_requests SET status='expired', decided_at=now(), decision_note='expired'
        WHERE status='pending' AND expires_at IS NOT NULL AND expires_at <= now() RETURNING id, client_id, run_id`)).rows;
  });
  for (const r of rows) {
    await withTenant(r.client_id, (db) => db.query(`UPDATE runs SET status='RUNNING' WHERE id=$1 AND client_id=$2 AND status='AWAITING_APPROVAL'`, [r.run_id, r.client_id]));
    await enqueueRun(r.client_id, r.run_id, { tag: `exp-${r.id}` });
  }
  return rows.length;
}
