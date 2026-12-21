import { withTenant } from "../tenant";
import { recordCost } from "../costs";
import { meterTokens } from "../billing/events";
import type { RiskTier } from "./risk";
import type { LlmUsage } from "../llm";

export type Role = "strategist" | "creator" | "critic" | "publisher" | "analyst" | "system";

export interface StepInput {
  clientId: string;
  goalId: string;
  role: Role;
  tool?: string;
  tier?: RiskTier;
  message: string;
  input?: unknown;
  output?: unknown;
  status?: "ok" | "error" | "blocked";
  usage?: LlmUsage;
  latencyMs?: number;
  provider?: string;
}

/** Append an audit/stream step and meter its cost. The SSE endpoint tails this table by seq. */
export async function logStep(s: StepInput): Promise<string> {
  const id = await withTenant(s.clientId, async (db) => {
    const { rows } = await db.query<{ id: string }>(
      `INSERT INTO agent_steps (goal_id, client_id, role, tool, risk_tier, message, input_json, output_json,
                                status, tokens_in, tokens_out, latency_ms, cost_usd)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id`,
      [s.goalId, s.clientId, s.role, s.tool ?? "", s.tier ?? "LOW", s.message,
        JSON.stringify(s.input ?? {}), JSON.stringify(s.output ?? {}), s.status ?? "ok",
        s.usage?.tokensIn ?? null, s.usage?.tokensOut ?? null, s.latencyMs ?? 0, s.usage?.costUsd ?? 0],
    );
    return rows[0].id;
  });
  if (s.usage && s.usage.costUsd > 0) {
    await recordCost({
      clientId: s.clientId, pipeline: "llm", provider: s.provider ?? "anthropic",
      units: s.usage.tokensIn + s.usage.tokensOut, costUsd: s.usage.costUsd,
      goalId: s.goalId, stepId: id, tokensIn: s.usage.tokensIn, tokensOut: s.usage.tokensOut,
      meta: { role: s.role, tool: s.tool ?? "" },
    });
  }
  if (s.usage && s.usage.tokensIn + s.usage.tokensOut > 0) {
    await meterTokens(s.clientId, id, s.usage.tokensIn + s.usage.tokensOut);
  }
  return id;
}

export async function timed<T>(fn: () => Promise<T>): Promise<{ result: T; ms: number }> {
  const t = Date.now();
  const result = await fn();
  return { result, ms: Date.now() - t };
}
