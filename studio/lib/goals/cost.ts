import { withTenant } from "../tenant";

export async function goalCost(clientId: string, goalId: string): Promise<number> {
  return withTenant(clientId, async (db) => {
    const r = await db.query<{ t: number }>(
      `SELECT coalesce(sum(cost_usd),0)::float t FROM cost_ledger WHERE goal_id=$1 AND client_id=$2`,
      [goalId, clientId],
    );
    return r.rows[0]?.t ?? 0;
  });
}
