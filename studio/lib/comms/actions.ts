"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { audit } from "../audit";
import { requireUser } from "../auth";
import { sql } from "../db";
import { resolveClient } from "../queries";
import { can } from "../rbac";
import { connectPhone, disconnectPhone } from "./accounts";
import { recordConsent, type Channel, type Consent } from "./gate";

const PAGE = "/settings/comms";
const str = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();
const fail = (path: string, e: unknown): never => redirect(`${path}?error=${encodeURIComponent((e as Error).message.slice(0, 200))}`);

async function admin() {
  const user = await requireUser();
  if (!can(user.role, "manage_connections")) redirect("/settings");
  return { user, client: await resolveClient(user) };
}

export async function saveAddressAction(fd: FormData): Promise<void> {
  const { user, client } = await admin();
  const address = str(fd, "postal_address").slice(0, 400);
  await sql(`UPDATE clients SET postal_address=$2 WHERE id=$1`, [client.id, address]);
  await audit({ clientId: client.id, actor: { type: "user", id: user.id }, action: "comms.address" });
  revalidatePath(PAGE);
  redirect(`${PAGE}?saved=1`);
}

export async function connectPhoneAction(fd: FormData): Promise<void> {
  const { user, client } = await admin();
  try {
    await connectPhone(client, user.id, { accountSid: str(fd, "account_sid"), authToken: str(fd, "auth_token"), number: str(fd, "number"), handoff: str(fd, "handoff") });
  } catch (e) { fail(PAGE, e); }
  revalidatePath(PAGE);
  redirect(`${PAGE}?saved=1`);
}

export async function disconnectPhoneAction(): Promise<void> {
  const { user, client } = await admin();
  await disconnectPhone(client.id, user.id);
  revalidatePath(PAGE);
  redirect(`${PAGE}?saved=1`);
}

export async function recordConsentAction(fd: FormData): Promise<void> {
  const user = await requireUser();
  const id = str(fd, "id"), path = `/leads/${encodeURIComponent(id)}`;
  if (!can(user.role, "edit")) redirect(path);
  const client = await resolveClient(user);
  try {
    await recordConsent(client.id, id, {
      channels: fd.getAll("channels").map(String) as Channel[],
      how: str(fd, "how") as Consent["how"],
      ai_calls: fd.get("ai_calls") === "1",
      wording: str(fd, "wording"),
      source: str(fd, "source"),
      at: str(fd, "at") || undefined,
    }, user.email);
  } catch (e) { fail(path, e); }
  await audit({ clientId: client.id, actor: { type: "user", id: user.id }, action: "lead.consent", target: id });
  revalidatePath(path);
  redirect(`${path}?saved=1`);
}
