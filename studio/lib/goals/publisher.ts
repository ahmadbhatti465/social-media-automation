import { meterPostPublished } from "../billing/events";
import { withTenant } from "../tenant";
import { callTool, ApprovalRequired } from "../agents/tools";
import { idempotencyKey, RateLimitedError } from "../agents/retry";
import { transition } from "./state";
import { logStep } from "../agents/steps";

interface PostRow {
  id: string; goal_id: string; platform: string; body: string; media_url: string; scheduled_at: Date;
  approval_status: string; publish_status: string;
}

/**
 * Publishes one approved post exactly once.
 *  1. Atomic claim: queued -> publishing (only one worker wins; a replayed job finds 0 rows and no-ops).
 *  2. The idempotency key is persisted with the claim and unique-indexed.
 *  3. A failed attempt returns the row to 'queued' (retryable) until `final`, then 'failed'.
 * A crash between the platform call and the DB write leaves the row in 'publishing' and it is NOT
 * auto-reclaimed — a human checks the platform — because retrying could double-post.
 */
export async function publishPost(clientId: string, postId: string, opts: { final?: boolean; onTime?: boolean } = {}): Promise<"published" | "skipped" | "retry" | "failed"> {
  const post = await withTenant(clientId, async (db) => {
    const { rows } = await db.query<PostRow>(
      `SELECT id, goal_id, platform, body, media_url, scheduled_at, approval_status, publish_status
         FROM campaign_posts
        WHERE id=$1 AND client_id=$2 AND publish_status='queued' AND approval_status='approved'
          AND ($3::boolean IS NOT TRUE OR scheduled_at <= now() + interval '1 minute') FOR UPDATE SKIP LOCKED`,
      [postId, clientId, !!opts.onTime],
    );
    if (!rows[0]) return null; // already claimed, published, not approved, or moved to a later time
    const key = idempotencyKey(rows[0].goal_id, rows[0].id, rows[0].platform, rows[0].scheduled_at);
    await db.query(
      `UPDATE campaign_posts SET publish_status='publishing', attempts=attempts+1, idempotency_key=$2, updated_at=now() WHERE id=$1`,
      [postId, key],
    );
    return { ...rows[0], key };
  });
  if (!post) return "skipped";

  const settings = await withTenant(clientId, async (db) => (await db.query(`SELECT autopilot_mode, medium_auto FROM workspace_settings WHERE client_id=$1`, [clientId])).rows[0]);
  const ctx = { clientId, goalId: post.goal_id, role: "publisher" as const, policy: { autopilot: !!settings?.autopilot_mode, mediumAuto: !!settings?.medium_auto }, approved: post.approval_status === "approved" };
  try {
    const out = await callTool(ctx, "publish_post", {
      postId: post.id, idempotencyKey: post.key, platform: post.platform, content: post.body,
      mediaUrls: post.media_url ? [post.media_url] : [], scheduledAt: post.scheduled_at.toISOString(),
    });
    await withTenant(clientId, (db) => db.query(`UPDATE campaign_posts SET publish_status='published', external_post_id=$2, published_via=$3, published_at=now(), last_error='', updated_at=now() WHERE id=$1`, [postId, out.externalId, out.mode]));
    // Postiz only took it so far. It is counted once the platform has it: lib/goals/postiz-sync.ts.
    if (out.mode !== "postiz") await meterPostPublished(clientId, postId);
    await finishPublishingIfDone(clientId, post.goal_id);
    return "published";
  } catch (e) {
    if (e instanceof RateLimitedError) { // nothing was sent: wait for our turn, however often that takes
      await withTenant(clientId, (db) => db.query(`UPDATE campaign_posts SET publish_status='queued', updated_at=now() WHERE id=$1`, [postId]));
      throw e;
    }
    const retryable = !(e instanceof ApprovalRequired) && (e as { retryable?: boolean }).retryable !== false;
    const final = opts.final || !retryable;
    await withTenant(clientId, (db) => db.query(`UPDATE campaign_posts SET publish_status=$2, last_error=$3, updated_at=now() WHERE id=$1`, [postId, final ? "failed" : "queued", (e as Error).message.slice(0, 500)]));
    if (final) { await finishPublishingIfDone(clientId, post.goal_id); return "failed"; }
    throw e; // let BullMQ back off and retry
  }
}

export async function finishPublishingIfDone(clientId: string, goalId: string): Promise<void> {
  await withTenant(clientId, async (db) => {
    // While posts still wait for approval, the campaign goes on whatever has been published.
    if ((await db.query<{ status: string }>(`SELECT status FROM campaign_goals WHERE id=$1 AND client_id=$2 FOR UPDATE`, [goalId, clientId])).rows[0]?.status !== "PUBLISHING") return;
    const { rows } = await db.query<{ open: number; ok: number }>(
      `SELECT count(*) FILTER (WHERE publish_status IN ('queued','publishing'))::int AS open,
              count(*) FILTER (WHERE publish_status='published')::int AS ok
         FROM campaign_posts WHERE goal_id=$1 AND approval_status='approved'`, [goalId]);
    if (rows[0].open > 0) return;
    if (rows[0].ok > 0) await transition(db, clientId, goalId, "MONITORING", "all posts published");
    else await transition(db, clientId, goalId, "FAILED", "no post could be published");
  }).catch(async (e) => { await logStep({ clientId, goalId, role: "system", message: `finish check: ${e.message}`, status: "error" }); });
}
