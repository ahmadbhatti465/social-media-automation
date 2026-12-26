"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { openWorkspace, requireUser } from "./auth";
import { requireOperator } from "./platform/guard";
import { rateLimit } from "./rate-limit";
import { localPath } from "./team";
import { addClient } from "./workspaces";

export async function switchWorkspaceAction(fd: FormData): Promise<void> {
  const user = await requireUser();
  const ok = await openWorkspace(user.id, String(fd.get("to") ?? ""));
  revalidatePath("/", "layout"); // nothing of the last client may stay on screen
  redirect(ok ? localPath(String(fd.get("next") ?? "/")) : "/clients?error=" + encodeURIComponent("You no longer have access to that client."));
}

export interface AddClientState { error?: string; id?: string; name?: string; link?: string; emailed?: boolean }

export async function addClientAction(_p: AddClientState, fd: FormData): Promise<AddClientState> {
  const op = await requireOperator("admin");
  const str = (k: string) => String(fd.get(k) ?? "").trim();
  if (!(await rateLimit(`add-client:${op.id}`, 30, 60 * 60_000)).ok) return { error: "That is a lot of new clients in an hour. Please wait a little." };
  try {
    const r = await addClient(op, {
      name: str("name"), email: str("email"), capUsd: Number(str("cap")),
      profile: { country: str("country"), industry: str("industry"), content_language: str("content_language") },
    });
    revalidatePath("/", "layout");
    return r;
  } catch (e) {
    return { error: (e as Error).message };
  }
}
