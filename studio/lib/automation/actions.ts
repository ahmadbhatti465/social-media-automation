"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { requireUser } from "../auth";
import { resolveClient } from "../queries";
import { can } from "../rbac";
import { setSchedule } from "./service";

export async function toggleScheduleAction(fd: FormData): Promise<void> {
  const user = await requireUser();
  if (!can(user.role, "manage_agents")) redirect("/settings");
  try {
    await setSchedule(await resolveClient(user), user.id, String(fd.get("task")), fd.get("enable") === "1");
  } catch (e) { redirect("/settings/automation?error=" + encodeURIComponent((e as Error).message.slice(0, 200))); }
  revalidatePath("/settings/automation");
  redirect("/settings/automation");
}
