"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { audit } from "./audit";
import { requireUser } from "./auth";
import { ensureForm, FORM_TEXTS, saveForm, translateForm } from "./lead-form";
import { resolveClient } from "./queries";
import { can } from "./rbac";
import { tSql } from "./tenant";

const PATH = "/settings/form";
const fail = (e: unknown): never => redirect(`${PATH}?error=${encodeURIComponent((e as Error).message.slice(0, 200))}`);

async function mine() {
  const user = await requireUser();
  if (!can(user.role, "manage_members")) fail(new Error("Only admins can change this page."));
  return { user, client: await resolveClient(user) };
}

export async function saveFormAction(fd: FormData): Promise<void> {
  const { user, client } = await mine();
  try {
    await ensureForm(client);
    await saveForm(client, { enabled: fd.get("enabled") === "on", privacyUrl: String(fd.get("privacy_url") ?? ""), texts: Object.fromEntries(Object.keys(FORM_TEXTS).map((k) => [k, String(fd.get(k) ?? "")])) });
  } catch (e) { fail(e); }
  await audit({ clientId: client.id, actor: { type: "user", id: user.id }, action: "form.change" });
  revalidatePath(PATH);
  redirect(`${PATH}?saved=1`);
}

export async function translateFormAction(): Promise<void> {
  const { user, client } = await mine();
  try {
    await ensureForm(client);
    const texts = await translateForm(client);
    if (!Object.keys(texts).length) throw new Error("There is nothing to translate, or your plan has no credits left.");
    await tSql(client.id, `UPDATE lead_forms SET texts=$2, language=$3, updated_at=now() WHERE client_id=$1`, [client.id, JSON.stringify(texts), client.content_language]);
  } catch (e) { fail(e); }
  await audit({ clientId: client.id, actor: { type: "user", id: user.id }, action: "form.translate", meta: { language: client.content_language } });
  revalidatePath(PATH);
  redirect(`${PATH}?saved=1`);
}
