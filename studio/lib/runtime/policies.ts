import { audit } from "../audit";
import { withTenant } from "../tenant";
import { mergeRules, Rules, type MergedRules, type RulesT } from "./guardrails";

/** Used if a stored policy no longer parses: fail closed, never open. */
const FAIL_CLOSED: RulesT = Rules.parse({ require_approval_tiers: ["LOW", "MEDIUM", "HIGH"], injection: "block" });

export interface StoredPolicy { id: string; agent_id: string | null; rules: RulesT; enabled: boolean; version: number; updated_at: string }

export async function getPolicy(clientId: string, agentId: string | null): Promise<StoredPolicy | null> {
  const row = await withTenant(clientId, async (db) => (await db.query<{ id: string; agent_id: string | null; rules: unknown; enabled: boolean; version: number; updated_at: string }>(
    agentId
      ? `SELECT id, agent_id, rules, enabled, version, updated_at FROM policies WHERE client_id=$1 AND agent_id=$2`
      : `SELECT id, agent_id, rules, enabled, version, updated_at FROM policies WHERE client_id=$1 AND agent_id IS NULL`,
    agentId ? [clientId, agentId] : [clientId])).rows[0]);
  if (!row) return null;
  const parsed = Rules.safeParse(row.rules);
  return { ...row, rules: parsed.success ? parsed.data : FAIL_CLOSED };
}

/** Workspace default + the agent's own policy, merged strictest-wins. Daily spend caps stay per-scope. */
export async function effectiveRules(clientId: string, agentId: string): Promise<{ rules: MergedRules; dayCaps: { workspace?: number; agent?: number } }> {
  const rows = await withTenant(clientId, async (db) => (await db.query<{ rules: unknown; agent_id: string | null }>(
    `SELECT rules, agent_id FROM policies WHERE client_id=$1 AND enabled AND (agent_id IS NULL OR agent_id=$2)`, [clientId, agentId])).rows);
  const parsed = rows.map((r) => { const p = Rules.safeParse(r.rules); return { agent: r.agent_id !== null, rules: p.success ? p.data : FAIL_CLOSED }; });
  return {
    rules: mergeRules(parsed.map((p) => p.rules)),
    dayCaps: { workspace: parsed.find((p) => !p.agent)?.rules.max_day_usd, agent: parsed.find((p) => p.agent)?.rules.max_day_usd },
  };
}

export async function savePolicy(clientId: string, userId: string, agentId: string | null, raw: unknown, enabled = true): Promise<void> {
  const rules = Rules.parse(raw);
  if (agentId) {
    const a = await withTenant(clientId, async (db) => (await db.query(`SELECT 1 FROM agents WHERE id=$1 AND client_id=$2`, [agentId, clientId])).rowCount);
    if (!a) throw new Error("Agent not found.");
  }
  await withTenant(clientId, async (db) => {
    const existing = (await db.query<{ id: string }>(
      agentId ? `SELECT id FROM policies WHERE client_id=$1 AND agent_id=$2 FOR UPDATE` : `SELECT id FROM policies WHERE client_id=$1 AND agent_id IS NULL FOR UPDATE`,
      agentId ? [clientId, agentId] : [clientId])).rows[0];
    if (existing) {
      await db.query(`UPDATE policies SET rules=$2, enabled=$3, version=version+1, updated_by=$4, updated_at=now() WHERE id=$1`, [existing.id, JSON.stringify(rules), enabled, userId]);
    } else {
      await db.query(`INSERT INTO policies (client_id, agent_id, rules, enabled, updated_by) VALUES ($1,$2,$3,$4,$5)`, [clientId, agentId, JSON.stringify(rules), enabled, userId]);
    }
  });
  await audit({ clientId, actor: { type: "user", id: userId }, action: "policy.save", target: agentId ?? "workspace",
    meta: { enabled, tools: Object.keys(rules.tools), injection: rules.injection, redact_pii: rules.redact_pii, role: rules.approvals.required_role } });
}

/** Executed (non-simulated) calls of a tool: in this run, and across the workspace in the last 24h. */
export async function toolUsage(clientId: string, runId: string, tool: string): Promise<{ toolRun: number; toolDay: number }> {
  return withTenant(clientId, async (db) => {
    const r = (await db.query<{ run: number; day: number }>(
      `SELECT count(*) FILTER (WHERE run_id=$3)::int AS run, count(*)::int AS day
         FROM run_steps WHERE client_id=$1 AND kind='tool' AND tool=$2 AND created_at > now() - interval '24 hours'
          AND coalesce(output_json->>'simulated','false') <> 'true' AND message NOT LIKE '%— blocked%'`, [clientId, tool, runId])).rows[0];
    return { toolRun: r.run, toolDay: r.day };
  });
}

/** LLM spend in the last 24h: workspace-wide, or just one agent's runs. */
export async function daySpend(clientId: string, agentId?: string): Promise<number> {
  return withTenant(clientId, async (db) => (await db.query<{ s: number }>(
    agentId
      ? `SELECT coalesce(sum(s.cost_usd),0)::float s FROM run_steps s JOIN runs r ON r.id=s.run_id WHERE s.client_id=$1 AND r.agent_id=$2 AND s.created_at > now() - interval '24 hours'`
      : `SELECT coalesce(sum(cost_usd),0)::float s FROM run_steps WHERE client_id=$1 AND created_at > now() - interval '24 hours'`,
    agentId ? [clientId, agentId] : [clientId])).rows[0].s);
}
