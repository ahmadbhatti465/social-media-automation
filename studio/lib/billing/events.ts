import { randomUUID } from "node:crypto";

import { recordCost } from "../costs";
import type { LlmUsage } from "../llm";
import { withTenant } from "../tenant";
import { recordBillableSafe } from "./meter";

/** A goal reached COMPLETED: one task, plus an outcome unit per attributed lead. */
export async function meterGoalCompletion(clientId: string, goalId: string): Promise<void> {
  await recordBillableSafe({ clientId, kind: "task.goal_completed", quantity: 1, ref: goalId, idempotencyKey: `task:goal:${goalId}` });
  const leads = await withTenant(clientId, async (db) => (await db.query<{ n: number }>(
    `SELECT coalesce(sum(l.leads),0)::int AS n FROM (
       SELECT DISTINCT ON (pm.post_id) pm.leads FROM post_metrics pm
         JOIN campaign_posts p ON p.id = pm.post_id
        WHERE p.goal_id = $1 ORDER BY pm.post_id, pm.id DESC) l`, [goalId])).rows[0]?.n ?? 0);
  // Key by goal: completion happens once, so the lead count is final here.
  await recordBillableSafe({ clientId, kind: "outcome.lead", quantity: leads, ref: goalId, idempotencyKey: `outcome:leads:${goalId}` });
}

export const meterPostPublished = (clientId: string, postId: string) =>
  recordBillableSafe({ clientId, kind: "outcome.post_published", quantity: 1, ref: postId, idempotencyKey: `outcome:post:${postId}` });

export const meterTokens = (clientId: string, stepId: string, tokens: number) =>
  recordBillableSafe({ clientId, kind: "usage.kilotoken", quantity: Math.round((tokens / 1000) * 1000) / 1000, ref: stepId, idempotencyKey: `usage:step:${stepId}` });

/** Model work outside a campaign, such as reading a website: kept in the cost ledger and charged by tokens, like the rest. */
export async function recordLlm(clientId: string, usage: LlmUsage, what: string): Promise<void> {
  const tokens = usage.tokensIn + usage.tokensOut;
  if (!tokens) return;
  await recordCost({ clientId, pipeline: "llm", provider: "anthropic", units: tokens, costUsd: usage.costUsd, tokensIn: usage.tokensIn, tokensOut: usage.tokensOut, meta: { what } });
  await meterTokens(clientId, randomUUID(), tokens);
}
