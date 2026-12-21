import { withTenant } from "../tenant";

export interface GoalSummary {
  id: string; objective: string; platforms: string[]; status: string; created_at: Date;
  failure_reason: string; cost_usd: number; posts: number; pending: number;
}

export const listGoals = (clientId: string) =>
  withTenant(clientId, async (db) => (await db.query<GoalSummary>(
    `SELECT g.id, g.objective, g.platforms, g.status, g.created_at, g.failure_reason,
            coalesce((SELECT sum(cost_usd) FROM cost_ledger c WHERE c.goal_id=g.id),0)::float AS cost_usd,
            (SELECT count(*) FROM campaign_posts p WHERE p.goal_id=g.id)::int AS posts,
            (SELECT count(*) FROM campaign_posts p WHERE p.goal_id=g.id AND p.approval_status='pending')::int AS pending
       FROM campaign_goals g WHERE g.client_id=$1 ORDER BY g.created_at DESC LIMIT 50`, [clientId])).rows);

export const getGoal = (clientId: string, id: string) =>
  withTenant(clientId, async (db) => (await db.query(`SELECT * FROM campaign_goals WHERE id=$1 AND client_id=$2`, [id, clientId])).rows[0] ?? null);

export const goalPosts = (clientId: string, goalId: string) =>
  withTenant(clientId, async (db) => (await db.query(
    `SELECT p.*, coalesce(m.impressions,0)::int impressions, coalesce(m.reach,0)::int reach, coalesce(m.clicks,0)::int clicks,
            coalesce(m.engagements,0)::int engagements, coalesce(m.leads,0)::int leads
       FROM campaign_posts p
       LEFT JOIN (SELECT post_id, sum(impressions) impressions, sum(reach) reach, sum(clicks) clicks, sum(engagements) engagements, sum(leads) leads
                    FROM post_metrics GROUP BY post_id) m ON m.post_id=p.id
      WHERE p.goal_id=$1 AND p.client_id=$2 ORDER BY p.scheduled_at`, [goalId, clientId])).rows);

export const goalCostUsd = (clientId: string, goalId: string) =>
  withTenant(clientId, async (db) => (await db.query<{ t: number }>(`SELECT coalesce(sum(cost_usd),0)::float t FROM cost_ledger WHERE goal_id=$1 AND client_id=$2`, [goalId, clientId])).rows[0].t);

export const pendingGoalPosts = (clientId: string) =>
  withTenant(clientId, async (db) => (await db.query<{ n: number }>(`SELECT count(*)::int n FROM campaign_posts WHERE client_id=$1 AND approval_status='pending'`, [clientId])).rows[0].n);
