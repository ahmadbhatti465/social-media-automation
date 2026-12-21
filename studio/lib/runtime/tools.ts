import { decryptSecret } from "../crypto";
import { sendEmail } from "../email";
import { many } from "../db";
import { withTenant } from "../tenant";
import type { RiskTier } from "../agents/risk";
import { assertSafeUrl, fillPath, MAX_RESPONSE_BYTES, readCapped, resolveAndCheck, validateInput } from "./safe-http";

export interface ToolSpec {
  name: string;
  description: string;
  input_schema: Record<string, any>;
  tier: RiskTier;
  kind: "builtin" | "http";
  httpToolId?: string;
}
export interface ToolOutcome { ok: boolean; output: unknown }

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const BUILTIN: Record<string, ToolSpec & { run: (input: any) => Promise<ToolOutcome> }> = {
  current_time: {
    name: "current_time", kind: "builtin", tier: "LOW",
    description: "Returns the current date and time in UTC (ISO 8601).",
    input_schema: { type: "object", properties: {}, additionalProperties: false },
    run: async () => ({ ok: true, output: { now: new Date().toISOString() } }),
  },
  send_email: {
    name: "send_email", kind: "builtin", tier: "HIGH",
    description: "Sends a plain-text email to up to 5 recipients. Use only when the task explicitly requires emailing someone.",
    input_schema: {
      type: "object", additionalProperties: false, required: ["to", "subject", "body"],
      properties: {
        to: { type: "array", items: { type: "string" } },
        subject: { type: "string", maxLength: 200 },
        body: { type: "string", maxLength: 5000 },
      },
    },
    run: async (i: { to: string[]; subject: string; body: string }) => {
      if (!i.to.length || i.to.length > 5 || !i.to.every((e) => EMAIL_RE.test(e))) return { ok: false, output: { error: "1-5 valid recipient addresses are required" } };
      const r = await sendEmail({ to: i.to, subject: i.subject, text: i.body, html: `<p>${esc(i.body).replace(/\n/g, "<br>")}</p>` });
      return { ok: true, output: { id: r.id, mode: r.mode } };
    },
  },
};

export const BUILTIN_TOOL_NAMES = Object.keys(BUILTIN);

interface HttpRow {
  id: string; name: string; description: string; method: string; path_template: string; input_schema: Record<string, any>; risk_tier: RiskTier;
}

/** Tools an agent may use right now: its allowlist ∩ (builtins + the tenant's HTTP tools). */
export async function loadTools(clientId: string, allow: string[]): Promise<Map<string, ToolSpec>> {
  const out = new Map<string, ToolSpec>();
  for (const name of allow) if (BUILTIN[name]) { const { run: _r, ...spec } = BUILTIN[name]; out.set(name, spec); }
  const custom = allow.filter((n) => !BUILTIN[n]);
  if (custom.length) {
    const rows = await withTenant(clientId, async (db) => (await db.query<HttpRow>(
      `SELECT id, name, description, method, path_template, input_schema, risk_tier FROM http_tools WHERE client_id=$1 AND name = ANY($2)`, [clientId, custom])).rows);
    for (const r of rows) out.set(r.name, { name: r.name, description: r.description, input_schema: r.input_schema, tier: r.risk_tier, kind: "http", httpToolId: r.id });
  }
  return out;
}

export const listHttpTools = (clientId: string) =>
  many<{ name: string; description: string; risk_tier: string }>(`SELECT name, description, risk_tier FROM http_tools WHERE client_id=$1 ORDER BY name`, [clientId]);

export function schemaProblems(spec: ToolSpec, input: unknown): string[] {
  return validateInput(spec.input_schema, input);
}

export async function executeTool(clientId: string, spec: ToolSpec, input: any): Promise<ToolOutcome> {
  if (spec.kind === "builtin") return BUILTIN[spec.name].run(input);
  return runHttpTool(clientId, spec.httpToolId!, input ?? {});
}

async function runHttpTool(clientId: string, toolId: string, args: Record<string, unknown>): Promise<ToolOutcome> {
  const row = await withTenant(clientId, async (db) => (await db.query<{
    method: string; path_template: string; base_url: string; allowed_hosts: string[]; auth_type: string; auth_header: string; secret_enc: string;
  }>(`SELECT t.method, t.path_template, c.base_url, c.allowed_hosts, c.auth_type, c.auth_header, c.secret_enc
        FROM http_tools t JOIN tool_connections c ON c.id = t.connection_id
       WHERE t.id=$1 AND t.client_id=$2`, [toolId, clientId])).rows[0]);
  if (!row) return { ok: false, output: { error: "tool is no longer configured" } };

  const { path, rest } = fillPath(row.path_template, args);
  const url = new URL(row.base_url.replace(/\/$/, "") + path);
  const hosts = row.allowed_hosts.length ? row.allowed_hosts : [new URL(row.base_url).hostname];
  const safe = assertSafeUrl(url.toString(), hosts);
  const hasBody = row.method !== "GET" && row.method !== "DELETE";
  if (!hasBody) for (const [k, v] of Object.entries(rest)) safe.searchParams.set(k, typeof v === "object" ? JSON.stringify(v) : String(v));
  await resolveAndCheck(safe);

  const headers: Record<string, string> = { accept: "application/json, text/plain;q=0.9", "user-agent": "gaas-agent/1.0" };
  if (hasBody) headers["content-type"] = "application/json";
  if (row.secret_enc && row.auth_type !== "none") {
    const secret = decryptSecret(row.secret_enc);
    if (row.auth_type === "bearer") headers.authorization = `Bearer ${secret}`;
    else if (row.auth_type === "basic") headers.authorization = `Basic ${Buffer.from(secret).toString("base64")}`;
    else if (row.auth_type === "header" && /^[A-Za-z0-9-]{1,60}$/.test(row.auth_header)) headers[row.auth_header] = secret;
  }
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 15_000);
  try {
    const res = await fetch(safe, {
      method: row.method, headers, body: hasBody ? JSON.stringify(rest) : undefined,
      redirect: "manual", signal: ctl.signal,
    });
    if (res.status >= 300 && res.status < 400) return { ok: false, output: { status: res.status, error: "redirects are not followed" } };
    const { text, truncated } = await readCapped(res, MAX_RESPONSE_BYTES);
    let body: unknown = text;
    try { body = JSON.parse(text); } catch { /* plain text */ }
    return { ok: res.ok, output: { status: res.status, body, ...(truncated ? { truncated: true } : {}) } };
  } catch (e) {
    return { ok: false, output: { error: (e as Error).name === "AbortError" ? "request timed out" : (e as Error).message } };
  } finally { clearTimeout(timer); }
}
