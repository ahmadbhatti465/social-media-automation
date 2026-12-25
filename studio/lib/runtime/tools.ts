import { decryptSecret } from "../crypto";
import { emailContact } from "../comms/email";
import { mayContact } from "../comms/gate";
import { getWorkspace } from "../queries";
import type { Lead } from "../types";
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

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Context every builtin tool receives: the tenant it is running for. */
interface ToolRunCtx { clientId: string }

/**
 * Audit M7: the agent's send_email tool may only reach addresses the workspace
 * already knows (its leads / database contacts) or domains explicitly allow-listed
 * via OUTBOUND_EMAIL_ALLOWED_DOMAINS. This stops an agent (or a prompt-injected
 * one) from using the platform's mail reputation to spam or exfiltrate to
 * arbitrary third parties. Fails closed on any lookup error.
 */
async function recipientsAllowed(clientId: string, emails: string[]): Promise<boolean> {
  if (process.env.MOCK_MODE === "true") return true; // local/dev/tests don't actually send
  const allowDomains = (process.env.OUTBOUND_EMAIL_ALLOWED_DOMAINS || "")
    .split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
  const needContact = emails
    .map((e) => e.toLowerCase())
    .filter((e) => !allowDomains.includes(e.split("@")[1] || ""));
  if (!needContact.length) return true;
  try {
    const known = await withTenant(clientId, async (db) => (await db.query<{ e: string }>(
      `SELECT lower(email) e FROM leads WHERE client_id=$1 AND lower(email)=ANY($2)
       UNION SELECT lower(email) e FROM database_contacts WHERE client_id=$1 AND lower(email)=ANY($2)`,
      [clientId, needContact])).rows.map((r) => r.e));
    return needContact.every((e) => known.includes(e));
  } catch {
    return false; // fail closed
  }
}

const BUILTIN: Record<string, ToolSpec & { run: (input: any, ctx: ToolRunCtx) => Promise<ToolOutcome> }> = {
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
    run: async (i: { to: string[]; subject: string; body: string }, ctx: ToolRunCtx) => {
      if (!i.to.length || i.to.length > 5 || !i.to.every((e) => EMAIL_RE.test(e))) return { ok: false, output: { error: "1-5 valid recipient addresses are required" } };
      if (!(await recipientsAllowed(ctx.clientId, i.to))) {
        return { ok: false, output: { error: "recipient not permitted: email a known contact of this workspace, or a domain in OUTBOUND_EMAIL_ALLOWED_DOMAINS" } };
      }
      const client = await getWorkspace(ctx.clientId);
      const leads = await withTenant(ctx.clientId, async (db) => (await db.query<Lead>(`SELECT * FROM leads WHERE client_id=$1 AND lower(email)=ANY($2)`, [ctx.clientId, i.to.map((e) => e.toLowerCase())])).rows);
      for (const l of leads) {
        const may = await mayContact(client, l, "email");
        if (!may.ok) return { ok: false, output: { error: `${l.email}: ${may.reason}` } };
      }
      // One message each: recipients never see each other, and every unsubscribe link is the reader's own.
      const sent: { id: string; mode: string }[] = [];
      for (const to of i.to) {
        try { sent.push(await emailContact(client, to, i.subject, i.body)); } catch (e) {
          return { ok: false, output: { error: `${to}: ${(e as Error).message}`, already_sent_to: i.to.slice(0, sent.length) } };
        }
      }
      return { ok: true, output: { id: sent[0].id, mode: sent[0].mode, sent: sent.length } };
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
  withTenant(clientId, async (db) => (await db.query<{ name: string; description: string; risk_tier: string }>(
    `SELECT name, description, risk_tier FROM http_tools WHERE client_id=$1 ORDER BY name`, [clientId])).rows);

export function schemaProblems(spec: ToolSpec, input: unknown): string[] {
  return validateInput(spec.input_schema, input);
}

export async function executeTool(clientId: string, spec: ToolSpec, input: any): Promise<ToolOutcome> {
  if (spec.kind === "builtin") return BUILTIN[spec.name].run(input, { clientId });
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
