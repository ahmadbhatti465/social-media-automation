import { one, sql } from "./db";

export type CostPipeline =
  | "llm"
  | "image"
  | "video"
  | "tts"
  | "voice_call"
  | "sms"
  | "lead_source"
  | "skip_trace"
  | "email"
  | "publishing"
  | "competitor_intel";

export async function recordCost(input: {
  clientId: string | null;
  pipeline: CostPipeline;
  provider: string;
  units?: number;
  costUsd?: number;
  meta?: Record<string, unknown>;
  goalId?: string | null;
  stepId?: string | null;
  tokensIn?: number | null;
  tokensOut?: number | null;
}): Promise<void> {
  await sql(
    `INSERT INTO cost_ledger (client_id, pipeline, provider, units, cost_usd, meta, goal_id, step_id, tokens_in, tokens_out)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
    [
      input.clientId,
      input.pipeline,
      input.provider,
      input.units ?? 0,
      input.costUsd ?? 0,
      JSON.stringify(input.meta ?? {}),
      input.goalId ?? null,
      input.stepId ?? null,
      input.tokensIn ?? null,
      input.tokensOut ?? null,
    ],
  );
}

export async function monthToDateCost(clientId: string): Promise<number> {
  const row = await one<{ total: number }>(
    `SELECT coalesce(sum(cost_usd), 0)::float AS total
       FROM cost_ledger
      WHERE client_id = $1 AND created_at >= date_trunc('month', now())`,
    [clientId],
  );
  return row?.total ?? 0;
}

/** Returns false when the client's monthly cap has been reached. */
export async function underCostCap(clientId: string, capUsd: number): Promise<boolean> {
  if (!capUsd || capUsd <= 0) return true;
  const spent = await monthToDateCost(clientId);
  return spent < capUsd;
}
