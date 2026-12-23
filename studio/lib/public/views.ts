import { toIso } from "./api";

export const agentView = (a: any) => ({ id: a.id, name: a.name, description: a.description, autonomy: a.autonomy, status: a.status, tools: a.tool_allowlist, version: a.version, created_at: toIso(a.created_at) });
export const runView = (r: any) => ({
  id: r.id, agent_id: r.agent_id, status: r.status, mode: r.mode, instruction: String(r.input?.instruction ?? "").slice(0, 500),
  result: r.result, error: r.error, steps: r.steps_count, cost_usd: Number(r.cost_usd), created_at: toIso(r.created_at), finished_at: toIso(r.finished_at),
});
export const approvalView = (a: any) => ({ id: a.id, run_id: a.run_id, tool: a.tool, risk_tier: a.risk_tier, summary: a.summary, reasons: a.reasons, required_role: a.required_role, created_at: toIso(a.requested_at), expires_at: toIso(a.expires_at) });
