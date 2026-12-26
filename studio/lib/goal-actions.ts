"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { after as afterResponse } from "next/server";
import { cancelLink, sendForApproval } from "./approval-links";
import { audit } from "./audit";
import { assertCanRun } from "./billing/entitlements";
import { requireUser } from "./auth";
import { hasRole, type RoleName } from "./rbac";
import { resolveClient } from "./queries";
import { withTenant } from "./tenant";
import { enqueueAdvance } from "./goals/queue";
import { approvePost, editPost, follow, regeneratePost, rejectPost } from "./goals/review";
import { underCostCap } from "./costs";
import { deleteConnection } from "./platforms/connections";
import { resolveReply } from "./goals/engage";
import { addMemory, deleteMemory, MEMORY_KINDS, updateMemory, type MemoryKind } from "./memory";
import { checkDestination } from "./links";
import { learnVoice } from "./voice/learn";
import { learnFromEdit, learnFromReason } from "./voice/lessons";

const str = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();
const PLATFORMS = ["linkedin", "x", "instagram", "meta"];

async function scope(min: RoleName = "editor") {
  const user = await requireUser();
  if (!hasRole(user.role, min)) {
    redirect(`/command-center?error=${encodeURIComponent(`Your role (${user.role}) cannot do that.`)}`);
  }
  const client = await resolveClient(user);
  return { user, client };
}
const bounce = (path: string, err: unknown): never => redirect(`${path}?error=${encodeURIComponent(String((err as Error)?.message ?? err).slice(0, 200))}`);

export async function createGoalAction(fd: FormData): Promise<void> {
  const { client } = await scope();
  const from = str(fd, "from") === "onboarding" ? "/onboarding" : "/command-center";
  let id = "";
  try {
    const objective = str(fd, "objective");
    if (objective.length < 8) throw new Error("Describe the objective in a sentence or more.");
    const platforms = fd.getAll("platforms").map(String).filter((p) => PLATFORMS.includes(p));
    if (!platforms.length) throw new Error("Pick at least one platform.");
    const days = Math.min(60, Math.max(1, Number(fd.get("days")) || 7));
    const destination = checkDestination(str(fd, "destination") === "url" ? str(fd, "destination_url") || "?" : str(fd, "destination"));
    await assertCanRun(client.id);
    if (!(await underCostCap(client.id, client.monthly_cost_cap_usd))) throw new Error("Monthly cost cap reached.");
    const banned = str(fd, "banned").split(",").map((s) => s.trim()).filter(Boolean);
    id = await withTenant(client.id, async (db) => {
      const { rows } = await db.query<{ autopilot_mode: boolean }>(`SELECT autopilot_mode FROM workspace_settings WHERE client_id=$1`, [client.id]);
      const r = await db.query<{ id: string }>(
        `INSERT INTO campaign_goals (client_id, objective, audience, platforms, ends_at, voice_json, kpi_targets, autopilot, cost_cap_usd, destination)
         VALUES ($1,$2,$3,$4, now() + ($5 || ' days')::interval, $6, $7, $8, $9, $10) RETURNING id`,
        [client.id, objective, str(fd, "audience"), platforms, String(days),
          JSON.stringify({ tone: str(fd, "tone"), banned }), JSON.stringify({ target: str(fd, "kpi") }),
          !!rows[0]?.autopilot_mode, Math.min(500, Math.max(1, Number(fd.get("budget")) || 25)), destination]);
      return r.rows[0].id;
    });
    await enqueueAdvance(client.id, id, { tag: "start" });
  } catch (e) { bounce(from, e); }
  redirect(`/command-center/${id}`);
}

async function postGoal(clientId: string, postId: string): Promise<string> {
  return withTenant(clientId, async (db) => {
    const { rows } = await db.query<{ goal_id: string }>(`SELECT goal_id FROM campaign_posts WHERE id=$1 AND client_id=$2`, [postId, clientId]);
    if (!rows[0]) throw new Error("post not found");
    return rows[0].goal_id;
  });
}

export async function reviewPostAction(fd: FormData): Promise<void> {
  const { user, client } = await scope("approver");
  const postId = str(fd, "post_id");
  const op = str(fd, "op");
  let goalId = "";
  try {
    goalId = await postGoal(client.id, postId);
    if (op === "approve") await follow(await approvePost(client.id, user.id, postId), client.id, goalId);
    else if (op === "reject" || op === "regenerate") {
      const reason = str(fd, "reason");
      // Saved first, so the new draft already follows it.
      if (reason) await learnFromReason(client.id, reason, postId);
      await follow(op === "reject" ? await rejectPost(client.id, postId) : await regeneratePost(client.id, postId), client.id, goalId);
    }
    else if (op === "edit") {
      const body = str(fd, "body");
      const r = await editPost(client.id, postId, body);
      learnLater(client.id, r.before, body, postId);
      if (!r.passed) throw new Error(`Saved, but it fails checks: ${r.issues.join("; ")}`);
    } else throw new Error("unknown action");
  } catch (e) { bounce(goalId ? `/command-center/${goalId}` : "/command-center", e); }
  revalidatePath(`/command-center/${goalId}`);
  redirect(`/command-center/${goalId}`);
}

/** Emails the client their approval link, or makes one to share by hand when no address is given. */
export async function sendForApprovalAction(fd: FormData): Promise<void> {
  const { user, client } = await scope();
  const goalId = str(fd, "goal_id"), back = `/command-center/${encodeURIComponent(goalId)}`;
  let q = "";
  try {
    const r = await sendForApproval(client.id, user.id, goalId, { name: str(fd, "name"), email: str(fd, "email") });
    q = r.emailed ? "sent=1" : "link=1";
  } catch (e) { bounce(back, e); }
  revalidatePath(back);
  redirect(`${back}?${q}`);
}

export async function cancelLinkAction(fd: FormData): Promise<void> {
  const { user, client } = await scope();
  const back = `/command-center/${encodeURIComponent(str(fd, "goal_id"))}`;
  try { await cancelLink(client.id, user.id, str(fd, "link_id")); } catch (e) { bounce(back, e); }
  revalidatePath(back);
  redirect(back);
}

export async function saveAutopilotAction(fd: FormData): Promise<void> {
  const { user, client } = await scope();
  if (!hasRole(user.role, "admin")) bounce("/command-center", "Only admins can change autopilot.");
  await withTenant(client.id, (db) => db.query(
    `INSERT INTO workspace_settings (client_id, autopilot_mode, medium_auto, auto_reply_enabled) VALUES ($1,$2,$3,$4)
     ON CONFLICT (client_id) DO UPDATE SET autopilot_mode=$2, medium_auto=$3, auto_reply_enabled=$4, updated_at=now()`,
    [client.id, fd.get("autopilot") === "on", fd.get("medium_auto") === "on", fd.get("auto_reply") === "on"]));
  await audit({ clientId: client.id, actor: { type: "user", id: user.id }, action: "policy.autopilot_change", meta: { autopilot: fd.get("autopilot") === "on", medium_auto: fd.get("medium_auto") === "on", auto_reply: fd.get("auto_reply") === "on" } });
  revalidatePath("/command-center");
  redirect("/command-center");
}

export async function disconnectAction(fd: FormData): Promise<void> {
  const { user, client } = await scope();
  if (!hasRole(user.role, "admin")) bounce("/command-center", "Only admins can disconnect accounts.");
  // Removes our stored tokens. Revoke the app's access in the platform's own settings to fully cut it off.
  await deleteConnection(client.id, str(fd, "platform"));
  await audit({ clientId: client.id, actor: { type: "user", id: user.id }, action: "connection.disconnect", target: str(fd, "platform") });
  revalidatePath("/command-center");
  redirect("/command-center?saved=1");
}

/** Learning asks a model, so it happens after the page has answered, and a failure costs the person nothing. */
function learnLater(clientId: string, before: string, body: string, ref: string): void {
  afterResponse(() => learnFromEdit(clientId, before, body, ref).catch((e) => console.error("[voice] no lesson from edit:", (e as Error).message)));
}

export async function learnVoiceAction(fd: FormData): Promise<void> {
  const { user, client } = await scope();
  const next = str(fd, "from") === "onboarding" ? "&next=onboarding" : "";
  let r = { pages: 0, learned: 0 };
  try { r = await learnVoice(client, user.id, { website: str(fd, "website"), samples: fd.getAll("sample").map(String) }); } catch (e) { bounce(next ? "/onboarding" : "/command-center/memory", e); }
  revalidatePath("/command-center/memory");
  redirect(`/command-center/memory?learned=${r.learned}&pages=${r.pages}${next}`);
}

export async function updateMemoryAction(fd: FormData): Promise<void> {
  const { client } = await scope();
  try { await updateMemory(client.id, str(fd, "id"), str(fd, "text")); } catch (e) { bounce("/command-center/memory", e); }
  revalidatePath("/command-center/memory");
  redirect("/command-center/memory?saved=1");
}

export async function addMemoryAction(fd: FormData): Promise<void> {
  const { client } = await scope();
  try {
    const kind = str(fd, "kind") as MemoryKind;
    if (!MEMORY_KINDS.includes(kind)) throw new Error("Pick a memory type.");
    await addMemory(client.id, kind, str(fd, "text"));
  } catch (e) { bounce("/command-center/memory", e); }
  revalidatePath("/command-center/memory");
  redirect("/command-center/memory?saved=1");
}

export async function deleteMemoryAction(fd: FormData): Promise<void> {
  const { client } = await scope();
  await deleteMemory(client.id, str(fd, "id"));
  revalidatePath("/command-center/memory");
  redirect("/command-center/memory");
}

export async function replyAction(fd: FormData): Promise<void> {
  const { client } = await scope();
  const goalId = str(fd, "goal_id");
  try {
    const op = str(fd, "op");
    if (op !== "send" && op !== "skip") throw new Error("unknown action");
    await resolveReply(client.id, str(fd, "reply_id"), op, str(fd, "text") || undefined);
  } catch (e) { bounce(`/command-center/${goalId}`, e); }
  revalidatePath(`/command-center/${goalId}`);
  redirect(`/command-center/${goalId}`);
}
