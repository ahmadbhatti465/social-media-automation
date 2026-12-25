"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { requireUser } from "./auth";
import { dismissOnboarding, nameWorkspace } from "./onboarding";
import { resolveClient } from "./queries";
import { can, type Action } from "./rbac";
import { getPolicy, savePolicy } from "./runtime/policies";

const str = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();
const back = (e?: unknown): never => redirect(e ? `/onboarding?error=${encodeURIComponent((e as Error).message.slice(0, 220))}` : "/onboarding");

async function ctx(action: Action) {
  const user = await requireUser();
  if (!can(user.role, action)) back(new Error(`Your role (${user.role}) cannot do that.`));
  return { userId: user.id, clientId: (await resolveClient(user)).id };
}

export async function nameWorkspaceAction(fd: FormData): Promise<void> {
  const c = await ctx("manage_agents");
  try { await nameWorkspace(c.clientId, c.userId, { name: str(fd, "name"), company: str(fd, "company"), city: str(fd, "city"), timezone: str(fd, "timezone") }); } catch (e) { back(e); }
  revalidatePath("/", "layout");
  back();
}

export async function firstPolicyAction(fd: FormData): Promise<void> {
  const c = await ctx("manage_policy");
  try {
    // Never replace rules someone already wrote on the Guardrails page.
    if (await getPolicy(c.clientId, null)) throw new Error("Limits are already set. Change them under Agents, then Guardrails.");
    await savePolicy(c.clientId, c.userId, null, {
      max_day_usd: Number(str(fd, "max_day_usd")), redact_pii: fd.get("redact_pii") === "on", injection: "flag",
      approvals: { required_role: str(fd, "required_role") || "approver" },
    });
  } catch (e) { back(e); }
  back();
}

export async function dismissOnboardingAction(): Promise<void> {
  const c = await ctx("manage_agents");
  await dismissOnboarding(c.clientId);
  revalidatePath("/", "layout");
  redirect("/command-center");
}
