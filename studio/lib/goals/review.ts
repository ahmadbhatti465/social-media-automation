import { withTenant } from "../tenant";
import { enqueueAdvance, enqueuePublish } from "./queue";
import { releasePosts, type Release } from "./release";
import { transition } from "./state";
import { deterministicCheck } from "../agents/critic";
import { logStep } from "../agents/steps";
import { checkDisclosures } from "../compliance";
import { getWorkspace } from "../queries";

export type ReviewResult = { goalStatus: string; advance: boolean; release: Release[] };

/** Hands the result of a review to the workers. Call after the review has been saved. */
export async function follow(res: ReviewResult, clientId: string, goalId: string): Promise<void> {
  for (const p of res.release) await enqueuePublish(clientId, p.id, p.at);
  if (res.advance) await enqueueAdvance(clientId, goalId, { tag: `${res.goalStatus}-${Date.now()}` });
}

async function resolveIfDone(clientId: string, goalId: string, db: import("pg").PoolClient): Promise<ReviewResult> {
  const { rows } = await db.query<{ status: string; pending: number; approved: number }>(
    `SELECT g.status,
            count(*) FILTER (WHERE p.approval_status='pending')::int pending,
            count(*) FILTER (WHERE p.approval_status='approved')::int approved
       FROM campaign_goals g LEFT JOIN campaign_posts p ON p.goal_id=g.id WHERE g.id=$1 GROUP BY g.status`, [goalId]);
  const r = rows[0];
  if (r.status !== "AWAITING_APPROVAL") return { goalStatus: r.status, advance: false, release: [] };
  // An approved post goes out on time, whether or not the rest has been decided.
  if (r.pending > 0) return { goalStatus: r.status, advance: false, release: await releasePosts(db, clientId, goalId) };
  if (r.approved > 0) { await transition(db, clientId, goalId, "SCHEDULED", "approvals complete"); return { goalStatus: "SCHEDULED", advance: true, release: [] }; }
  await transition(db, clientId, goalId, "FAILED", "all posts were rejected");
  return { goalStatus: "FAILED", advance: false, release: [] };
}

export async function approvePost(clientId: string, userId: string | null, postId: string, by = "a human"): Promise<ReviewResult> {
  const out = await withTenant(clientId, async (db) => {
    const { rows } = await db.query<{ goal_id: string; critic_json: { passed?: boolean }; approval_status: string }>(
      `SELECT goal_id, critic_json, approval_status FROM campaign_posts WHERE id=$1 AND client_id=$2 FOR UPDATE`, [postId, clientId]);
    const p = rows[0];
    if (!p) throw new Error("post not found");
    if (p.approval_status === "approved") return null; // pressed twice, or two people at once
    if (p.approval_status === "rejected") throw new Error("This post was rejected.");
    if (!p.critic_json?.passed) throw new Error("This draft failed the brand/compliance check. Edit it until it passes before approving.");
    await db.query(`UPDATE campaign_posts SET approval_status='approved', approved_by=$3, change_done_at=CASE WHEN change_requested_at IS NULL THEN NULL ELSE coalesce(change_done_at, now()) END, updated_at=now() WHERE id=$1 AND client_id=$2`, [postId, clientId, userId]);
    return { goalId: p.goal_id, res: await resolveIfDone(clientId, p.goal_id, db) };
  });
  if (!out) return { goalStatus: "", advance: false, release: [] };
  await logStep({ clientId, goalId: out.goalId, role: "system", tier: "HIGH", message: `Post approved by ${by}` });
  return out.res;
}

export async function rejectPost(clientId: string, postId: string): Promise<ReviewResult> {
  return withTenant(clientId, async (db) => {
    const { rows } = await db.query<{ goal_id: string }>(`UPDATE campaign_posts SET approval_status='rejected', updated_at=now() WHERE id=$1 AND client_id=$2 AND publish_status='none' RETURNING goal_id`, [postId, clientId]);
    if (!rows[0]) throw new Error("This post is gone, or already on its way out.");
    return resolveIfDone(clientId, rows[0].goal_id, db);
  });
}

/** Edits copy and re-runs the deterministic critic so an edit can never smuggle in banned words. */
export async function editPost(clientId: string, postId: string, body: string): Promise<{ passed: boolean; issues: string[]; before: string }> {
  const who = await getWorkspace(clientId);
  return withTenant(clientId, async (db) => {
    const { rows } = await db.query<{ platform: string; goal_id: string; approval_status: string; body: string }>(`SELECT platform, goal_id, approval_status, body FROM campaign_posts WHERE id=$1 AND client_id=$2 FOR UPDATE`, [postId, clientId]);
    const p = rows[0];
    if (!p) throw new Error("post not found");
    if (p.approval_status !== "pending") throw new Error(p.approval_status === "approved" ? "This post is already approved, so its text can no longer change." : "This post was rejected.");
    const mem = await db.query<{ text: string }>(`SELECT text FROM brand_memory WHERE client_id=$1 AND kind='banned_word'`, [clientId]);
    const issues = deterministicCheck({ platform: p.platform, text: body, bannedWords: mem.rows.map((r) => r.text), who });
    issues.push(...checkDisclosures(body, who).map((f) => `${f.term}: ${f.suggestion}`));
    await db.query(`UPDATE campaign_posts SET body=$3, critic_json=$4, change_done_at = CASE WHEN change_requested_at IS NULL THEN NULL ELSE now() END, updated_at=now() WHERE id=$1 AND client_id=$2`,
      [postId, clientId, body, JSON.stringify({ passed: issues.length === 0, issues })]);
    return { passed: issues.length === 0, issues, before: p.body };
  });
}

/** Drops the draft and sends the goal back to GENERATING_ASSETS, which re-drafts any missing blueprint post. */
export async function regeneratePost(clientId: string, postId: string): Promise<ReviewResult> {
  return withTenant(clientId, async (db) => {
    const { rows } = await db.query<{ goal_id: string; publish_status: string }>(`SELECT goal_id, publish_status FROM campaign_posts WHERE id=$1 AND client_id=$2 FOR UPDATE`, [postId, clientId]);
    const p = rows[0];
    if (!p) throw new Error("post not found");
    if (p.publish_status !== "none") throw new Error("already queued for publishing");
    await db.query(`DELETE FROM campaign_posts WHERE id=$1 AND client_id=$2`, [postId, clientId]);
    await transition(db, clientId, p.goal_id, "GENERATING_ASSETS", "regenerate requested");
    return { goalStatus: "GENERATING_ASSETS", advance: true, release: [] };
  });
}
