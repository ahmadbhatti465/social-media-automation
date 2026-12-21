import type { PoolClient } from "pg";

export const GOAL_STATUSES = [
  "QUEUED",
  "RESEARCHING",
  "PLANNING_CONTENT",
  "GENERATING_ASSETS",
  "AWAITING_APPROVAL",
  "SCHEDULED",
  "PUBLISHING",
  "MONITORING",
  "COMPLETED",
  "FAILED",
] as const;
export type GoalStatus = (typeof GOAL_STATUSES)[number];

/** Allowed transitions. FAILED is reachable from any non-terminal state. */
export const TRANSITIONS: Record<GoalStatus, readonly GoalStatus[]> = {
  QUEUED: ["RESEARCHING", "FAILED"],
  RESEARCHING: ["PLANNING_CONTENT", "FAILED"],
  PLANNING_CONTENT: ["GENERATING_ASSETS", "FAILED"],
  GENERATING_ASSETS: ["AWAITING_APPROVAL", "SCHEDULED", "FAILED"], // SCHEDULED: autopilot skips the gate
  AWAITING_APPROVAL: ["SCHEDULED", "GENERATING_ASSETS", "FAILED"], // back to GENERATING on regenerate
  SCHEDULED: ["PUBLISHING", "AWAITING_APPROVAL", "FAILED"],
  PUBLISHING: ["MONITORING", "SCHEDULED", "FAILED"], // SCHEDULED: more posts remain
  MONITORING: ["COMPLETED", "FAILED"],
  COMPLETED: [],
  FAILED: [],
};

export class InvalidTransitionError extends Error {
  constructor(
    public from: GoalStatus,
    public to: GoalStatus,
  ) {
    super(`invalid goal transition ${from} -> ${to}`);
  }
}

export function canTransition(from: GoalStatus, to: GoalStatus): boolean {
  return TRANSITIONS[from].includes(to);
}

export function assertTransition(from: GoalStatus, to: GoalStatus): void {
  if (!canTransition(from, to)) throw new InvalidTransitionError(from, to);
}

/**
 * Moves a goal to `to` inside the caller's transaction. Locks the row so two
 * workers cannot race; throws on an illegal move. Returns false (no-op) if the
 * goal is already in `to`, which makes retried jobs idempotent.
 */
export async function transition(
  db: PoolClient,
  clientId: string,
  goalId: string,
  to: GoalStatus,
  reason = "",
): Promise<boolean> {
  const { rows } = await db.query<{ status: GoalStatus }>(
    `SELECT status FROM campaign_goals WHERE id = $1 AND client_id = $2 FOR UPDATE`,
    [goalId, clientId],
  );
  const cur = rows[0]?.status;
  if (!cur) throw new Error("goal not found");
  if (cur === to) return false;
  assertTransition(cur, to);
  await db.query(
    `UPDATE campaign_goals SET status = $3, failure_reason = CASE WHEN $3 = 'FAILED' THEN $4 ELSE failure_reason END,
            updated_at = now() WHERE id = $1 AND client_id = $2`,
    [goalId, clientId, to, reason],
  );
  await db.query(
    `INSERT INTO campaign_goal_transitions (goal_id, client_id, from_status, to_status, reason)
     VALUES ($1, $2, $3, $4, $5)`,
    [goalId, clientId, cur, to, reason],
  );
  return true;
}
