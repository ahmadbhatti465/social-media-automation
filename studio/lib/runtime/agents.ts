import { z } from "zod";

import { audit } from "../audit";
import { encryptSecret, CURRENT_KEY_VERSION } from "../crypto";
import { withTenant } from "../tenant";
import { BUILTIN_TOOL_NAMES } from "./tools";
import { assertSafeUrl } from "./safe-http";
import { assertCanCreateAgent } from "./capacity";
import { templateById } from "./templates";

export interface AgentRow {
  id: string; name: string; description: string; template: string; system_prompt: string; model: string;
  tool_allowlist: string[]; outcome_tools: string[]; autonomy: "manual" | "assisted" | "auto";
  max_steps: number; max_cost_usd: number; status: "active" | "paused"; version: number; updated_at: string;
}

export const AgentInput = z.object({
  name: z.string().trim().min(2).max(60),
  description: z.string().trim().max(300).default(""),
  system_prompt: z.string().max(8000).default(""),
  tool_allowlist: z.array(z.string().regex(/^[a-z][a-z0-9_]{1,39}$/)).max(30).default([]),
  outcome_tools: z.array(z.string()).max(30).default([]),
  autonomy: z.enum(["manual", "assisted", "auto"]).default("manual"),
  max_steps: z.number().int().min(1).max(200).default(20),
  max_cost_usd: z.number().min(0.1).max(100).default(5),
});
export type AgentInputT = z.infer<typeof AgentInput>;

/** Keeps what each version said, so a change can be compared and undone. */
const saveVersion = (db: import("pg").PoolClient, clientId: string, agentId: string, version: number, input: AgentInputT, userId: string) =>
  db.query(`INSERT INTO agent_versions (client_id, agent_id, version, snapshot, created_by) VALUES ($1,$2,$3,$4,$5)`, [clientId, agentId, version, JSON.stringify(input), userId]);

const COLS = `id, name, description, template, system_prompt, model, tool_allowlist, outcome_tools, autonomy, max_steps, max_cost_usd::float, status, version, updated_at`;

export const listAgents = (clientId: string) =>
  withTenant(clientId, async (db) => (await db.query<AgentRow>(`SELECT ${COLS} FROM agents WHERE client_id=$1 ORDER BY created_at DESC`, [clientId])).rows);

export const getAgent = (clientId: string, id: string) =>
  withTenant(clientId, async (db) => (await db.query<AgentRow>(`SELECT ${COLS} FROM agents WHERE client_id=$1 AND id=$2`, [clientId, id])).rows[0] ?? null);

/** Every allowlisted tool must exist (builtin or one of the tenant's HTTP tools); outcome tools ⊆ allowlist. */
async function checkTools(clientId: string, input: AgentInputT): Promise<void> {
  const custom = input.tool_allowlist.filter((t) => !BUILTIN_TOOL_NAMES.includes(t));
  if (custom.length) {
    const found = await withTenant(clientId, async (db) => (await db.query<{ name: string }>(`SELECT name FROM http_tools WHERE client_id=$1 AND name = ANY($2)`, [clientId, custom])).rows.map((r) => r.name));
    const missing = custom.filter((c) => !found.includes(c));
    if (missing.length) throw new Error(`Unknown tool(s): ${missing.join(", ")}`);
  }
  const stray = input.outcome_tools.filter((t) => !input.tool_allowlist.includes(t));
  if (stray.length) throw new Error(`Outcome tool(s) must also be allowed tools: ${stray.join(", ")}`);
}

export async function createAgent(clientId: string, userId: string, raw: unknown, templateId = "custom"): Promise<string> {
  const input = AgentInput.parse(raw);
  const tpl = templateById(templateId);
  if (!tpl || tpl.workflowHref) throw new Error("That template can't be created as an agent.");
  await checkTools(clientId, input);
  await assertCanCreateAgent(clientId);
  const id = await withTenant(clientId, async (db) => {
    try {
      const created = (await db.query<{ id: string }>(
        `INSERT INTO agents (client_id, name, description, template, system_prompt, tool_allowlist, outcome_tools, autonomy, max_steps, max_cost_usd, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
        [clientId, input.name, input.description, tpl.id, input.system_prompt, input.tool_allowlist, input.outcome_tools, input.autonomy, input.max_steps, input.max_cost_usd, userId])).rows[0].id;
      await saveVersion(db, clientId, created, 1, input, userId);
      return created;
    } catch (e) {
      if ((e as { code?: string }).code === "23505") throw new Error("An agent with that name already exists.");
      throw e;
    }
  });
  await audit({ clientId, actor: { type: "user", id: userId }, action: "agent.create", target: id, meta: { template: tpl.id, autonomy: input.autonomy } });
  return id;
}

export async function updateAgent(clientId: string, userId: string, id: string, raw: unknown): Promise<void> {
  const input = AgentInput.parse(raw);
  await checkTools(clientId, input);
  const before = await getAgent(clientId, id);
  if (!before) throw new Error("Agent not found.");
  await withTenant(clientId, async (db) => {
    const r = await db.query<{ version: number }>(
    `UPDATE agents SET name=$3, description=$4, system_prompt=$5, tool_allowlist=$6, outcome_tools=$7, autonomy=$8, max_steps=$9, max_cost_usd=$10,
            version = version + 1, updated_at = now() WHERE id=$1 AND client_id=$2 RETURNING version`,
    [id, clientId, input.name, input.description, input.system_prompt, input.tool_allowlist, input.outcome_tools, input.autonomy, input.max_steps, input.max_cost_usd]);
    if (r.rows[0]) await saveVersion(db, clientId, id, r.rows[0].version, input, userId);
  });
  await audit({ clientId, actor: { type: "user", id: userId }, action: "agent.update", target: id,
    meta: { autonomy: [before.autonomy, input.autonomy], tools: input.tool_allowlist } });
}

export interface AgentVersion { version: number; snapshot: AgentInputT; created_at: string; author: string | null; runs: number; succeeded: number; failed: number }

/** Every saved version with how its real (non-test) runs went. */
export const listVersions = (clientId: string, agentId: string) =>
  withTenant(clientId, async (db) => (await db.query<AgentVersion>(
    `SELECT v.version, v.snapshot, v.created_at, u.name AS author, coalesce(s.runs,0)::int AS runs, coalesce(s.succeeded,0)::int AS succeeded, coalesce(s.failed,0)::int AS failed
       FROM agent_versions v LEFT JOIN users u ON u.id = v.created_by
       LEFT JOIN (SELECT (agent_snapshot->>'version')::int AS version, count(*) AS runs, count(*) FILTER (WHERE status='SUCCEEDED') AS succeeded, count(*) FILTER (WHERE status='FAILED') AS failed
                    FROM runs WHERE agent_id=$2 AND mode='live' GROUP BY 1) s ON s.version = v.version
      WHERE v.client_id=$1 AND v.agent_id=$2 ORDER BY v.version DESC LIMIT 50`, [clientId, agentId])).rows);

/** Makes an old version current by saving it again as a new one; history is never rewritten. */
export async function restoreVersion(clientId: string, userId: string, agentId: string, version: number): Promise<void> {
  const v = await withTenant(clientId, async (db) => (await db.query<{ snapshot: unknown }>(`SELECT snapshot FROM agent_versions WHERE client_id=$1 AND agent_id=$2 AND version=$3`, [clientId, agentId, version])).rows[0]);
  if (!v) throw new Error("Version not found.");
  await updateAgent(clientId, userId, agentId, v.snapshot);
}

export async function setAgentStatus(clientId: string, userId: string, id: string, status: "active" | "paused"): Promise<void> {
  await withTenant(clientId, (db) => db.query(`UPDATE agents SET status=$3, updated_at=now() WHERE id=$1 AND client_id=$2`, [id, clientId, status]));
  await audit({ clientId, actor: { type: "user", id: userId }, action: `agent.${status === "paused" ? "pause" : "resume"}`, target: id });
}

export async function deleteAgent(clientId: string, userId: string, id: string): Promise<void> {
  await withTenant(clientId, (db) => db.query(`DELETE FROM agents WHERE id=$1 AND client_id=$2`, [id, clientId]));
  await audit({ clientId, actor: { type: "user", id: userId }, action: "agent.delete", target: id });
}

// ── tool connections & HTTP tools ───────────────────────────────────────────

export const ConnectionInput = z.object({
  name: z.string().trim().min(2).max(60),
  base_url: z.string().url().max(300),
  allowed_hosts: z.array(z.string().trim().toLowerCase().max(200)).max(10).default([]),
  auth_type: z.enum(["none", "bearer", "header", "basic"]).default("none"),
  auth_header: z.string().regex(/^[A-Za-z0-9-]{0,60}$/).default(""),
  secret: z.string().max(2000).default(""),
});

export async function createConnection(clientId: string, userId: string, raw: unknown): Promise<string> {
  const i = ConnectionInput.parse(raw);
  const hosts = i.allowed_hosts.length ? i.allowed_hosts : [new URL(i.base_url).hostname];
  assertSafeUrl(i.base_url, hosts); // throws on http://, private IPs, host mismatch
  if (i.auth_type !== "none" && !i.secret) throw new Error("A secret is required for this auth type.");
  if (i.auth_type === "header" && !i.auth_header) throw new Error("Header name is required.");
  const id = await withTenant(clientId, async (db) => (await db.query<{ id: string }>(
    `INSERT INTO tool_connections (client_id, name, base_url, allowed_hosts, auth_type, auth_header, secret_enc, key_version)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
    [clientId, i.name, i.base_url, hosts, i.auth_type, i.auth_header, i.secret ? encryptSecret(i.secret) : "", CURRENT_KEY_VERSION])).rows[0].id);
  await audit({ clientId, actor: { type: "user", id: userId }, action: "connection.create", target: i.name, meta: { host: hosts[0], auth: i.auth_type } });
  return id;
}

export const HttpToolInput = z.object({
  connection_id: z.string().uuid(),
  name: z.string().regex(/^[a-z][a-z0-9_]{1,39}$/),
  description: z.string().trim().min(5).max(500),
  method: z.enum(["GET", "POST", "PUT", "PATCH", "DELETE"]).default("GET"),
  path_template: z.string().regex(/^\/[A-Za-z0-9._~\/{}:-]*$/).max(200),
  input_schema: z.record(z.string(), z.any()).default({ type: "object", properties: {}, additionalProperties: false }),
  risk_tier: z.enum(["LOW", "MEDIUM", "HIGH"]).optional(),
});

export async function createHttpTool(clientId: string, userId: string, raw: unknown): Promise<string> {
  const i = HttpToolInput.parse(raw);
  if (BUILTIN_TOOL_NAMES.includes(i.name)) throw new Error("That name is reserved by a built-in tool.");
  if (i.input_schema.type !== "object") throw new Error("input_schema must be an object schema.");
  // Reads default to LOW, anything that changes state defaults to HIGH (needs approval).
  const tier = i.risk_tier ?? (i.method === "GET" ? "LOW" : "HIGH");
  const id = await withTenant(clientId, async (db) => {
    const c = await db.query(`SELECT 1 FROM tool_connections WHERE id=$1 AND client_id=$2`, [i.connection_id, clientId]);
    if (!c.rowCount) throw new Error("Connection not found.");
    try {
      return (await db.query<{ id: string }>(
        `INSERT INTO http_tools (client_id, connection_id, name, description, method, path_template, input_schema, risk_tier)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
        [clientId, i.connection_id, i.name, i.description, i.method, i.path_template, JSON.stringify(i.input_schema), tier])).rows[0].id;
    } catch (e) {
      if ((e as { code?: string }).code === "23505") throw new Error("A tool with that name already exists.");
      throw e;
    }
  });
  await audit({ clientId, actor: { type: "user", id: userId }, action: "tool.create", target: i.name, meta: { method: i.method, tier } });
  return id;
}

export async function deleteHttpTool(clientId: string, userId: string, id: string): Promise<void> {
  await withTenant(clientId, (db) => db.query(`DELETE FROM http_tools WHERE id=$1 AND client_id=$2`, [id, clientId]));
  await audit({ clientId, actor: { type: "user", id: userId }, action: "tool.delete", target: id });
}

export const listConnections = (clientId: string) =>
  withTenant(clientId, async (db) => (await db.query<{ id: string; name: string; base_url: string; auth_type: string }>(
    `SELECT id, name, base_url, auth_type FROM tool_connections WHERE client_id=$1 ORDER BY name`, [clientId])).rows);

export const listHttpToolRows = (clientId: string) =>
  withTenant(clientId, async (db) => (await db.query<{ id: string; name: string; description: string; method: string; path_template: string; risk_tier: string; connection: string }>(
    `SELECT t.id, t.name, t.description, t.method, t.path_template, t.risk_tier, c.name AS connection
       FROM http_tools t JOIN tool_connections c ON c.id=t.connection_id WHERE t.client_id=$1 ORDER BY t.name`, [clientId])).rows);
