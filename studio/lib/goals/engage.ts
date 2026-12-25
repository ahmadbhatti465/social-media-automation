import { z } from "zod";
import { completeJson } from "../llm";
import { withTenant } from "../tenant";
import { callTool, ApprovalRequired } from "../agents/tools";
import { logStep } from "../agents/steps";
import { deterministicCheck } from "../agents/critic";
import { gate, type WorkspacePolicy } from "../agents/risk";
import { getConnection } from "../platforms/connections";
import { getWorkspace } from "../queries";

const MAX_NEW_PER_POST = 20;
const MAX_AUTO_PER_POST = 5;
const MIN_CONFIDENCE = 0.8;

const Classification = z.object({
  isFaq: z.boolean(),
  confidence: z.number().min(0).max(1),
  reply: z.string().max(600),
});

export interface EngagePolicy extends WorkspacePolicy { autoReply?: boolean }

/**
 * Reads new comments on a published post, drafts replies to routine questions, and either
 * auto-sends (only if the workspace enabled auto-reply AND the MEDIUM tier gate allows it AND
 * the draft passes the critic) or leaves them in the queue for a human. Comment text is untrusted.
 */
export async function engageComments(
  clientId: string,
  goalId: string,
  post: { id: string; platform: string; external_post_id: string },
  policy: EngagePolicy,
): Promise<{ new: number; autoSent: number; queued: number }> {
  const out = { new: 0, autoSent: 0, queued: 0 };
  if (!post.external_post_id) return out;
  const conn = await getConnection(clientId, post.platform);
  if (!conn) return out;
  const ctx = { clientId, goalId, role: "publisher" as const, policy };

  const listed = await callTool(ctx, "list_comments", { platform: post.platform, externalId: post.external_post_id }) as
    { accountRef: string; comments: { id: string; text: string; authorId?: string; authorName?: string }[] };

  const seen = new Set((await withTenant(clientId, async (db) =>
    (await db.query<{ comment_id: string }>(`SELECT comment_id FROM comment_replies WHERE post_id=$1`, [post.id])).rows)).map((r) => r.comment_id));
  const fresh = listed.comments.filter((c) => c.text.trim() && !seen.has(c.id) && c.authorId !== listed.accountRef).slice(0, MAX_NEW_PER_POST);
  if (!fresh.length) return out;

  const who = await getWorkspace(clientId);
  const banned = await withTenant(clientId, async (db) =>
    (await db.query<{ text: string }>(`SELECT text FROM brand_memory WHERE client_id=$1 AND kind='banned_word'`, [clientId])).rows.map((r) => r.text));

  for (const c of fresh) {
    out.new++;
    const { value: v, usage } = await completeJson({
      system: "You manage social comments for a brand. Decide if a comment is a routine FAQ-style question you can answer safely and briefly without making commitments, prices, promises, medical/legal/financial claims or sharing links. If unsure, isFaq=false.",
      instruction: `Return {"isFaq":boolean,"confidence":0-1,"reply":string}. reply must be friendly, in the same language as the comment, under 300 characters, with no links, and empty when isFaq is false.`,
      data: { platform: post.platform, comment: c.text },
      schema: Classification,
      maxTokens: 400,
      mock: () => {
        const q = /\?|how much|price|when|where|how do|link|available/i.test(c.text);
        return { isFaq: q, confidence: q ? 0.9 : 0.2, reply: q ? "Thanks for asking! Send us a message and we will help you out." : "" };
      },
    });
    await logStep({ clientId, goalId, role: "publisher", message: `Comment triaged (${v.isFaq ? "FAQ" : "not a FAQ"}, ${Math.round(v.confidence * 100)}%)`, usage });

    const issues = v.reply ? deterministicCheck({ platform: post.platform, text: v.reply, bannedWords: banned, who }) : [];
    if (/https?:\/\/|www\./i.test(v.reply)) issues.push("reply contains a link");
    const usable = v.isFaq && !!v.reply.trim() && issues.length === 0;

    const rowId = await withTenant(clientId, async (db) => (await db.query<{ id: string }>(
      `INSERT INTO comment_replies (client_id, goal_id, post_id, platform, comment_id, author, comment_text, is_faq, confidence, draft, status)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT (post_id, comment_id) DO NOTHING RETURNING id`,
      [clientId, goalId, post.id, post.platform, c.id, c.authorName ?? c.authorId ?? "", c.text.slice(0, 2000), v.isFaq, v.confidence, usable ? v.reply : "", usable ? "pending" : "skipped"])).rows[0]?.id);
    if (!rowId || !usable) continue;

    const auto = !!policy.autoReply && v.confidence >= MIN_CONFIDENCE && gate("MEDIUM", policy) === "allow" && out.autoSent < MAX_AUTO_PER_POST;
    if (!auto) { out.queued++; continue; }
    try {
      await callTool(ctx, "reply_to_comment", { platform: post.platform, externalPostId: post.external_post_id, commentId: c.id, text: v.reply });
      await setStatus(clientId, rowId, "sent", "", true);
      out.autoSent++;
    } catch (e) {
      if (e instanceof ApprovalRequired) { out.queued++; continue; }
      await setStatus(clientId, rowId, "failed", (e as Error).message.slice(0, 300), true);
    }
  }
  return out;
}

const setStatus = (clientId: string, id: string, status: string, error = "", auto = false) =>
  withTenant(clientId, (db) => db.query(`UPDATE comment_replies SET status=$3, error=$4, auto_sent=$5, updated_at=now() WHERE id=$1 AND client_id=$2`, [id, clientId, status, error, auto]));

/** A human reviewed (and possibly edited) the draft: send it, or skip it. */
export async function resolveReply(clientId: string, replyId: string, op: "send" | "skip", text?: string): Promise<void> {
  const row = await withTenant(clientId, async (db) => (await db.query<{ goal_id: string; platform: string; comment_id: string; status: string; draft: string; external_post_id: string }>(
    `SELECT r.goal_id, r.platform, r.comment_id, r.status, r.draft, p.external_post_id
       FROM comment_replies r JOIN campaign_posts p ON p.id = r.post_id WHERE r.id=$1 AND r.client_id=$2`, [replyId, clientId])).rows[0]);
  if (!row) throw new Error("reply not found");
  if (row.status !== "pending" && row.status !== "failed") throw new Error("this reply was already handled");
  if (op === "skip") { await setStatus(clientId, replyId, "skipped"); return; }
  const body = (text ?? row.draft).trim();
  const banned = await withTenant(clientId, async (db) => (await db.query<{ text: string }>(`SELECT text FROM brand_memory WHERE client_id=$1 AND kind='banned_word'`, [clientId])).rows.map((r) => r.text));
  const issues = deterministicCheck({ platform: row.platform, text: body, bannedWords: banned, who: await getWorkspace(clientId) });
  if (issues.length) throw new Error(`Reply fails brand checks: ${issues.join("; ")}`);
  // Mark first so a double click cannot send twice; revert on failure.
  const claimed = await withTenant(clientId, async (db) => (await db.query(`UPDATE comment_replies SET status='sent', draft=$3, updated_at=now() WHERE id=$1 AND client_id=$2 AND status IN ('pending','failed')`, [replyId, clientId, body])).rowCount);
  if (!claimed) throw new Error("this reply was already handled");
  try {
    await callTool({ clientId, goalId: row.goal_id, role: "publisher", policy: { autopilot: false, mediumAuto: false }, approved: true }, "reply_to_comment",
      { platform: row.platform, externalPostId: row.external_post_id, commentId: row.comment_id, text: body });
  } catch (e) {
    await setStatus(clientId, replyId, "failed", (e as Error).message.slice(0, 300));
    throw e;
  }
}
