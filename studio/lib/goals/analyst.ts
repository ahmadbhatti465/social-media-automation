import { z } from "zod";
import { completeJson } from "../llm";
import { withTenant } from "../tenant";
import { logStep } from "../agents/steps";
import type { GoalRow } from "./orchestrator";
import { addMemory } from "../memory";

export async function generateRecommendations(clientId: string, goalId: string, goal: GoalRow) {
  const rows = await withTenant(clientId, async (db) => (await db.query(
    `SELECT p.platform, p.hook, p.scheduled_at,
            coalesce(sum(m.impressions),0)::int impressions, coalesce(sum(m.clicks),0)::int clicks,
            coalesce(sum(m.engagements),0)::int engagements, coalesce(sum(m.leads),0)::int leads
       FROM campaign_posts p LEFT JOIN post_metrics m ON m.post_id = p.id
      WHERE p.goal_id=$1 AND p.publish_status='published' GROUP BY p.id`, [goalId])).rows);
  const { value, usage } = await completeJson({
    system: "You are a social media performance analyst. Give specific, evidence-based optimization recommendations tied to the numbers. Do not invent data.",
    instruction: `Compare results to the goal and KPI targets. Return {"recommendations":[{"title":string,"detail":string}]} (max 5).`,
    data: { objective: goal.objective, posts: rows },
    schema: z.object({ recommendations: z.array(z.object({ title: z.string(), detail: z.string() })).max(5) }),
    mock: () => ({ recommendations: rows.length ? [{ title: "Double down on the top performer", detail: `Repeat the format of "${(rows[0] as any).hook}".` }] : [] }),
  });
  await withTenant(clientId, (db) => db.query(`UPDATE campaign_goals SET recommendations=$3 WHERE id=$1 AND client_id=$2`, [goalId, clientId, JSON.stringify(value.recommendations)]));
  await logStep({ clientId, goalId, role: "analyst", message: `Generated ${value.recommendations.length} optimization recommendations`, usage });
  if (await rememberTopPost(clientId, goalId).catch(() => false)) await logStep({ clientId, goalId, role: "analyst", message: "Saved the top-performing post to brand memory" });
}

/** Feedback loop: the best-performing post becomes brand memory so future drafts can learn from it. */
export async function rememberTopPost(clientId: string, goalId: string): Promise<boolean> {
  const top = await withTenant(clientId, async (db) => (await db.query<{ id: string; platform: string; body: string; score: number }>(
    `SELECT p.id, p.platform, p.body, coalesce(sum(m.engagements),0)::int AS score
       FROM campaign_posts p JOIN post_metrics m ON m.post_id=p.id
      WHERE p.goal_id=$1 AND p.publish_status='published' GROUP BY p.id HAVING sum(m.engagements) > 0
      ORDER BY score DESC LIMIT 1`, [goalId])).rows[0]);
  if (!top) return false;
  const exists = await withTenant(clientId, async (db) => (await db.query(`SELECT 1 FROM brand_memory WHERE client_id=$1 AND kind='top_post' AND metadata->>'postId'=$2`, [clientId, top.id])).rowCount);
  if (exists) return false;
  await addMemory(clientId, "top_post", `${top.platform} post that performed well (${top.score} engagements): ${top.body}`, { postId: top.id, goalId, score: top.score });
  return true;
}
