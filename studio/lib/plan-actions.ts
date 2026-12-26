"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { requireUser } from "./auth";
import { guardLegacySpend } from "./billing/legacy";
import { planMonth, prepareDue, prepareMonth, savePlan } from "./plans";
import { resolveClient } from "./queries";
import { can } from "./rbac";
import type { Client, SessionUser } from "./types";

const str = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();

async function ctx(): Promise<{ user: SessionUser; client: Client }> {
  const user = await requireUser();
  if (!can(user.role, "manage_agents")) redirect(`/plan?error=${encodeURIComponent("Only workspace admins can change the plan.")}`);
  return { user, client: await resolveClient(user) };
}

export interface PlanState { error?: string }

export async function savePlanAction(_p: PlanState, fd: FormData): Promise<PlanState> {
  const { user, client } = await ctx();
  const auto = fd.get("auto") === "on";
  try {
    await savePlan(client, user.id, {
      posts: Number(str(fd, "posts")), platforms: fd.getAll("platforms").map(String), objective: str(fd, "objective"), audience: str(fd, "audience"),
      themes: str(fd, "themes"), destination: str(fd, "destination") === "url" ? str(fd, "destination_url") || "?" : str(fd, "destination"),
      budget: Number(str(fd, "budget")), startNow: str(fd, "start") === "now", auto,
    });
    // What is due starts at once instead of tomorrow morning.
    if (auto) { await guardLegacySpend(client); await prepareDue(client); }
  } catch (e) { return { error: (e as Error).message }; }
  revalidatePath("/plan");
  redirect("/plan?saved=1");
}

export async function prepareMonthAction(fd: FormData): Promise<void> {
  const { client } = await ctx();
  let to = "/plan";
  try {
    await guardLegacySpend(client);
    to = `/command-center/${(await prepareMonth(client, planMonth(str(fd, "month"), client.timezone))).id}`;
  } catch (e) { to = `/plan?error=${encodeURIComponent((e as Error).message.slice(0, 200))}`; }
  revalidatePath("/plan");
  redirect(to);
}
