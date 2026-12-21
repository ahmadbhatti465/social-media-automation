import { one } from "../db";

export async function goalCost(goalId: string): Promise<number> {
  const r = await one<{ t: number }>(`SELECT coalesce(sum(cost_usd),0)::float t FROM cost_ledger WHERE goal_id=$1`, [goalId]);
  return r?.t ?? 0;
}
