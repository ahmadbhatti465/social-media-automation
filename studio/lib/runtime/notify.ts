import { sendEmail } from "../email";
import { withTenant } from "../tenant";

/** Best-effort email to approvers/admins/owners when a run is waiting on a human. */
export async function notifyApprovers(clientId: string, runId: string, agentName: string, approvals: { tool: string; summary: string }[]): Promise<void> {
  const to = await withTenant(clientId, async (db) => (await db.query<{ email: string }>(
    `SELECT u.email FROM memberships m JOIN users u ON u.id=m.user_id
      WHERE m.client_id=$1 AND m.role IN ('owner','admin','approver','client') LIMIT 10`, [clientId])).rows.map((r) => r.email));
  if (!to.length) return;
  const base = (process.env.APP_URL || "http://localhost:3000").replace(/\/$/, "");
  const lines = approvals.map((a) => `• ${a.summary}`).join("\n");
  await sendEmail({
    to, subject: `Approval needed: ${agentName}`,
    text: `Agent "${agentName}" is waiting for your approval:\n\n${lines}\n\nReview: ${base}/inbox`,
    html: `<p>Agent <b>${agentName.replace(/</g, "&lt;")}</b> is waiting for your approval.</p><p><a href="${base}/inbox">Open the approval inbox</a></p>`,
  });
}

/** Overdue approval: tell the people who can always decide (admins and owners). */
export async function notifyEscalation(clientId: string, runId: string, summary: string): Promise<void> {
  const to = await withTenant(clientId, async (db) => (await db.query<{ email: string }>(
    `SELECT u.email FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.client_id=$1 AND m.role IN ('owner','admin') LIMIT 10`, [clientId])).rows.map((r) => r.email));
  if (!to.length) return;
  const base = (process.env.APP_URL || "http://localhost:3000").replace(/\/$/, "");
  await sendEmail({
    to, subject: "Escalated: an agent action is still waiting for approval",
    text: `This request has been waiting past its escalation time:\n\n${summary}\n\nReview: ${base}/inbox (run ${runId})`,
    html: `<p>An agent action is overdue for approval.</p><p><code>${summary.replace(/</g, "&lt;")}</code></p><p><a href="${base}/inbox">Open the approval inbox</a></p>`,
  });
}
