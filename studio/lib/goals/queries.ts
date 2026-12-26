import { withTenant } from "../tenant";

/** The newest numbers of post `p`. Platforms report running totals, so adding snapshots up would count people many times. */
export const LATEST_METRICS = `(SELECT * FROM post_metrics pm WHERE pm.post_id = p.id ORDER BY pm.id DESC LIMIT 1)`;

/** The first line of post `p` as it went out, which an edit may have made different from the planned hook. */
export const OPENING = `left(coalesce(nullif(split_part(btrim(p.body), E'\\n', 1), ''), p.hook), 200)`;

/** Platforms do not report leads; our own tracked links do. */
export const leadsFrom = (clientId: string, postId: string): Promise<number> =>
  withTenant(clientId, async (db) => (await db.query<{ n: number }>(`SELECT count(*)::int n FROM leads d JOIN tracked_links l ON l.id=d.link_id WHERE l.post_id=$1 AND d.client_id=$2`, [postId, clientId])).rows[0].n);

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
            coalesce(m.engagements,0)::int engagements, greatest(coalesce(m.leads,0), t.leads)::int leads, t.visits, t.tracked
       FROM campaign_posts p
       LEFT JOIN LATERAL ${LATEST_METRICS} m ON true
       CROSS JOIN LATERAL (SELECT EXISTS (SELECT 1 FROM tracked_links l WHERE l.post_id=p.id) AS tracked,
                                  (SELECT count(*) FROM link_visits v JOIN tracked_links l ON l.id=v.link_id WHERE l.post_id=p.id)::int AS visits,
                                  (SELECT count(*) FROM leads d JOIN tracked_links l ON l.id=d.link_id WHERE l.post_id=p.id)::int AS leads) t
      WHERE p.goal_id=$1 AND p.client_id=$2 ORDER BY p.scheduled_at`, [goalId, clientId])).rows);

export const goalCostUsd = (clientId: string, goalId: string) =>
  withTenant(clientId, async (db) => (await db.query<{ t: number }>(`SELECT coalesce(sum(cost_usd),0)::float t FROM cost_ledger WHERE goal_id=$1 AND client_id=$2`, [goalId, clientId])).rows[0].t);

export const pendingGoalPosts = (clientId: string) =>
  withTenant(clientId, async (db) => (await db.query<{ n: number }>(`SELECT count(*)::int n FROM campaign_posts WHERE client_id=$1 AND approval_status='pending'`, [clientId])).rows[0].n);
