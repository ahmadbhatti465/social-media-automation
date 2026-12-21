"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { requireUser } from "../auth";
import { resolveClient } from "../queries";
import { can, type Action } from "../rbac";
import { createAgent, createConnection, createHttpTool, deleteAgent, deleteHttpTool, setAgentStatus, updateAgent } from "./agents";
import { decideApproval } from "./approvals";
import { setKillSwitch } from "./capacity";
import { savePolicy } from "./policies";
import { cancelRun, startRun } from "./engine";
import { templateById } from "./templates";

const str = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 220);

async function ctx(action: Action, back: string) {
  const user = await requireUser();
  if (!can(user.role, action)) redirect(`${back}?error=${encodeURIComponent(`Your role (${user.role}) cannot do that.`)}`);
  return { user, client: await resolveClient(user) };
}

function agentFields(fd: FormData, fallbackPrompt = "") {
  const tools = fd.getAll("tools").map(String);
  return {
    name: str(fd, "name"),
    description: str(fd, "description"),
    system_prompt: str(fd, "system_prompt") || fallbackPrompt,
    tool_allowlist: tools,
    outcome_tools: fd.getAll("outcome_tools").map(String).filter((t) => tools.includes(t)),
    autonomy: str(fd, "autonomy") || "manual",
    max_steps: Number(fd.get("max_steps") || 20),
    max_cost_usd: Number(fd.get("max_cost_usd") || 5),
  };
}

export async function createAgentAction(fd: FormData): Promise<void> {
  const { user, client } = await ctx("manage_agents", "/agents");
  let id = "";
  try {
    const tpl = templateById(str(fd, "template"));
    if (!tpl) throw new Error("Pick a template.");
    const fields = agentFields(fd, tpl.system_prompt);
    if (!fd.getAll("tools").length) { fields.tool_allowlist = tpl.tool_allowlist; fields.outcome_tools = tpl.outcome_tools; }
    id = await createAgent(client.id, user.id, { ...fields, autonomy: str(fd, "autonomy") || tpl.autonomy }, tpl.id);
  } catch (e) { redirect(`/agents?error=${encodeURIComponent(msg(e))}`); }
  revalidatePath("/agents");
  redirect(`/agents/${id}`);
}

export async function updateAgentAction(fd: FormData): Promise<void> {
  const { user, client } = await ctx("manage_agents", "/agents");
  const id = str(fd, "id");
  try { await updateAgent(client.id, user.id, id, agentFields(fd)); }
  catch (e) { redirect(`/agents/${id}?error=${encodeURIComponent(msg(e))}`); }
  revalidatePath(`/agents/${id}`);
  redirect(`/agents/${id}?saved=1`);
}

export async function toggleAgentAction(fd: FormData): Promise<void> {
  const { user, client } = await ctx("manage_agents", "/agents");
  const id = str(fd, "id");
  await setAgentStatus(client.id, user.id, id, str(fd, "status") === "paused" ? "paused" : "active");
  revalidatePath(`/agents/${id}`);
  redirect(`/agents/${id}`);
}

export async function deleteAgentAction(fd: FormData): Promise<void> {
  const { user, client } = await ctx("manage_agents", "/agents");
  await deleteAgent(client.id, user.id, str(fd, "id"));
  revalidatePath("/agents");
  redirect("/agents");
}

export async function startRunAction(fd: FormData): Promise<void> {
  const { user, client } = await ctx("run_agents", "/agents");
  const agentId = str(fd, "agent_id");
  let runId = "";
  try {
    ({ runId } = await startRun({ clientId: client.id, agentId, instruction: str(fd, "instruction"), actor: { type: "user", id: user.id }, dryRun: fd.get("dry_run") === "on" }));
  } catch (e) { redirect(`/agents/${agentId}?error=${encodeURIComponent(msg(e))}`); }
  redirect(`/runs/${runId}`);
}

export async function cancelRunAction(fd: FormData): Promise<void> {
  const { user, client } = await ctx("run_agents", "/agents");
  const id = str(fd, "id");
  await cancelRun(client.id, id, { type: "user", id: user.id });
  revalidatePath(`/runs/${id}`);
  redirect(`/runs/${id}`);
}

export async function decideApprovalAction(fd: FormData): Promise<void> {
  const { user, client } = await ctx("approve", "/inbox");
  const decision = str(fd, "decision") === "approved" ? "approved" : "rejected";
  const err = await decideApproval(client.id, str(fd, "id"), user, decision, str(fd, "note"));
  revalidatePath("/inbox");
  redirect(err ? `/inbox?error=${encodeURIComponent(err)}` : `/inbox?done=${decision}`);
}

export async function createConnectionAction(fd: FormData): Promise<void> {
  const { user, client } = await ctx("manage_agents", "/agents/tools");
  try {
    await createConnection(client.id, user.id, {
      name: str(fd, "name"), base_url: str(fd, "base_url"),
      allowed_hosts: str(fd, "allowed_hosts").split(",").map((s) => s.trim()).filter(Boolean),
      auth_type: str(fd, "auth_type") || "none", auth_header: str(fd, "auth_header"), secret: String(fd.get("secret") ?? ""),
    });
  } catch (e) { redirect(`/agents/tools?error=${encodeURIComponent(msg(e))}`); }
  revalidatePath("/agents/tools");
  redirect("/agents/tools?saved=1");
}

export async function createHttpToolAction(fd: FormData): Promise<void> {
  const { user, client } = await ctx("manage_agents", "/agents/tools");
  try {
    let schema: unknown = undefined;
    const raw = str(fd, "input_schema");
    if (raw) { try { schema = JSON.parse(raw); } catch { throw new Error("Input schema must be valid JSON."); } }
    await createHttpTool(client.id, user.id, {
      connection_id: str(fd, "connection_id"), name: str(fd, "name"), description: str(fd, "description"),
      method: str(fd, "method") || "GET", path_template: str(fd, "path_template"), ...(schema ? { input_schema: schema } : {}),
      ...(str(fd, "risk_tier") ? { risk_tier: str(fd, "risk_tier") } : {}),
    });
  } catch (e) { redirect(`/agents/tools?error=${encodeURIComponent(msg(e))}`); }
  revalidatePath("/agents/tools");
  redirect("/agents/tools?saved=1");
}

export async function deleteHttpToolAction(fd: FormData): Promise<void> {
  const { user, client } = await ctx("manage_agents", "/agents/tools");
  await deleteHttpTool(client.id, user.id, str(fd, "id"));
  revalidatePath("/agents/tools");
  redirect("/agents/tools");
}

export async function killSwitchAction(fd: FormData): Promise<void> {
  const { user, client } = await ctx("manage_agents", "/agents");
  await setKillSwitch(client.id, user.id, str(fd, "on") === "1", str(fd, "reason") || "emergency stop");
  revalidatePath("/agents");
  redirect("/agents");
}

const list = (s: string) => s.split(",").map((x) => x.trim()).filter(Boolean);
const optNum = (fd: FormData, k: string) => { const v = str(fd, k); return v === "" ? undefined : Number(v); };

export async function savePolicyAction(fd: FormData): Promise<void> {
  const { user, client } = await ctx("manage_policy", "/agents");
  const agentId = str(fd, "agent_id") || null;
  const back = `/agents/policies${agentId ? `?agent=${agentId}` : ""}`;
  try {
    let tools: unknown = {};
    const rawTools = str(fd, "tools");
    if (rawTools) { try { tools = JSON.parse(rawTools); } catch { throw new Error("Tool rules must be valid JSON."); } }
    const rules: Record<string, unknown> = {
      tools,
      require_approval_tiers: fd.getAll("tiers").map(String),
      approvals: {
        required_role: str(fd, "required_role") || "approver",
        ttl_hours: optNum(fd, "ttl_hours"), escalate_after_hours: optNum(fd, "escalate_after_hours"),
        no_self_approval: fd.get("no_self_approval") === "on",
      },
      redact_pii: fd.get("redact_pii") === "on",
      injection: str(fd, "injection") || "flag",
      max_run_usd: optNum(fd, "max_run_usd"), max_day_usd: optNum(fd, "max_day_usd"),
    };
    if (fd.get("window_on") === "on") {
      rules.time_window = {
        tz: str(fd, "tz") || "UTC", days: fd.getAll("days").map(Number), start: str(fd, "start") || "09:00", end: str(fd, "end") || "17:00",
        outside: str(fd, "outside") || "require_approval",
      };
    }
    const banned = list(str(fd, "banned")), must = list(str(fd, "must_include")), maxChars = optNum(fd, "max_chars");
    if (banned.length || must.length || maxChars !== undefined) rules.output_rules = { banned_phrases: banned, must_include: must, max_chars: maxChars };
    // JSON.stringify drops undefined, so unset numbers simply disappear.
    await savePolicy(client.id, user.id, agentId, JSON.parse(JSON.stringify(rules)), fd.get("enabled") === "on");
  } catch (e) {
    redirect(`${back}${back.includes("?") ? "&" : "?"}error=${encodeURIComponent(msg(e))}`);
  }
  revalidatePath("/agents/policies");
  redirect(`${back}${back.includes("?") ? "&" : "?"}saved=1`);
}
