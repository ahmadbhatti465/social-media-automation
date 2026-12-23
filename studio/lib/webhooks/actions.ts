"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { requireUser } from "../auth";
import { clearSessionCookie } from "../auth";
import { deleteWorkspace } from "../privacy";
import { resolveClient } from "../queries";
import { can } from "../rbac";
import { createEndpoint, deleteEndpoint, emitEvent, setEndpointEnabled } from "./service";

export interface EndpointFormState { secret?: string; error?: string }

async function admin() {
  const user = await requireUser();
  if (!can(user.role, "manage_keys")) throw new Error("Only admins can manage webhooks.");
  return { user, client: await resolveClient(user) };
}

export async function createEndpointAction(_p: EndpointFormState, fd: FormData): Promise<EndpointFormState> {
  try {
    const { user, client } = await admin();
    const { secret } = await createEndpoint(client.id, user.id, { url: String(fd.get("url") ?? "").trim(), events: fd.getAll("events").map(String), description: String(fd.get("description") ?? "") });
    revalidatePath("/settings/webhooks");
    return { secret };
  } catch (e) { return { error: e instanceof Error ? e.message.slice(0, 200) : "Could not create endpoint" }; }
}

export async function toggleEndpointAction(fd: FormData): Promise<void> {
  const { user, client } = await admin();
  await setEndpointEnabled(client.id, user.id, String(fd.get("id")), fd.get("enable") === "1");
  revalidatePath("/settings/webhooks");
}
export async function deleteEndpointAction(fd: FormData): Promise<void> {
  const { user, client } = await admin();
  await deleteEndpoint(client.id, user.id, String(fd.get("id")));
  revalidatePath("/settings/webhooks");
}
export async function pingEndpointAction(fd: FormData): Promise<void> {
  const { client } = await admin();
  await emitEvent(client.id, "test.ping", { message: "Hello from your workspace" }, String(fd.get("id")));
  revalidatePath("/settings/webhooks");
}

export async function deleteWorkspaceAction(fd: FormData): Promise<void> {
  const user = await requireUser();
  if (!can(user.role, "manage_billing")) redirect("/settings/data?error=" + encodeURIComponent("Only the workspace owner can delete it."));
  const client = await resolveClient(user);
  try { await deleteWorkspace(client.id, user.id, String(fd.get("confirm") ?? "")); }
  catch (e) { redirect("/settings/data?error=" + encodeURIComponent((e as Error).message.slice(0, 200))); }
  await clearSessionCookie();
  redirect("/login");
}
