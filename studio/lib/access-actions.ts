"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";

import { generateKey, normalizeScopes } from "./api-keys";
import { audit } from "./audit";
import { requireUser } from "./auth";
import {
  changeRole,
  createInvite,
  removeMember,
  revokeInvite,
} from "./members";

import { tx } from "./db";
import { resolveClient } from "./queries";
import { can } from "./rbac";

export interface KeyFormState {
  key?: string;
  error?: string;
}

async function adminCtx() {
  const user = await requireUser();
  if (!can(user.role, "manage_keys")) throw new Error("Only admins can manage API keys.");
  const client = await resolveClient(user);
  const ip = (await headers()).get("x-forwarded-for")?.split(",")[0]?.trim() ?? "";
  return { user, client, ip };
}

/** Creates a key and returns the plaintext exactly once (never stored). */
export async function createApiKeyAction(
  _prev: KeyFormState,
  fd: FormData,
): Promise<KeyFormState> {
  try {
    const { user, client, ip } = await adminCtx();
    const name = String(fd.get("name") ?? "").trim().slice(0, 80) || "Untitled key";
    const scopes = normalizeScopes(fd.getAll("scopes").map(String));
    const g = generateKey();
    await tx(async (db) => {
      await db.query(`SELECT set_config('app.client_id', $1, true)`, [client.id]);
      await db.query(
        `INSERT INTO api_keys (client_id, name, prefix, key_hash, scopes, created_by)
         VALUES ($1,$2,$3,$4,$5,$6)`,
        [client.id, name, g.prefix, g.hash, scopes, user.id],
      );
    });
    await audit({
      clientId: client.id,
      actor: { type: "user", id: user.id },
      action: "apikey.create",
      target: g.prefix,
      meta: { name, scopes },
      ip,
    });
    revalidatePath("/settings/access");
    return { key: g.key };
  } catch (err) {
    return { error: err instanceof Error ? err.message : "Could not create key" };
  }
}

export async function revokeApiKeyAction(fd: FormData): Promise<void> {
  const { user, client, ip } = await adminCtx();
  const id = String(fd.get("id") ?? "");
  const prefix = await tx(async (db) => {
    await db.query(`SELECT set_config('app.client_id', $1, true)`, [client.id]);
    const r = await db.query<{ prefix: string }>(
      `UPDATE api_keys SET revoked_at = now()
        WHERE id = $1 AND client_id = $2 AND revoked_at IS NULL RETURNING prefix`,
      [id, client.id],
    );
    return r.rows[0]?.prefix ?? "";
  });
  if (prefix) {
    await audit({
      clientId: client.id,
      actor: { type: "user", id: user.id },
      action: "apikey.revoke",
      target: prefix,
      ip,
    });
  }
  revalidatePath("/settings/access");
}

// ── members & invites ──────────────────────────────────────────────────────

export interface InviteFormState {
  link?: string;
  emailed?: boolean;
  error?: string;
}

async function memberCtx() {
  const user = await requireUser();
  if (!can(user.role, "manage_members")) throw new Error("Only admins can manage members.");
  return { user, client: await resolveClient(user) };
}

export async function inviteMemberAction(_p: InviteFormState, fd: FormData): Promise<InviteFormState> {
  try {
    const { user, client } = await memberCtx();
    const invited = await createInvite({
      clientId: client.id,
      actorId: user.id,
      actorRole: user.role,
      email: String(fd.get("email") ?? ""),
      role: String(fd.get("role") ?? "viewer"),
      appUrl: process.env.APP_URL || "http://localhost:3000",
      clientName: client.name,
    });
    revalidatePath("/settings/members");
    return invited;
  } catch (err) {
    return { error: err instanceof Error ? err.message : "Could not invite" };
  }
}

export async function revokeInviteAction(fd: FormData): Promise<void> {
  const { user, client } = await memberCtx();
  await revokeInvite(client.id, String(fd.get("id") ?? ""), user.id);
  revalidatePath("/settings/members");
}

export async function changeRoleAction(fd: FormData): Promise<void> {
  const { user, client } = await memberCtx();
  await changeRole(client.id, user, String(fd.get("user_id") ?? ""), String(fd.get("role") ?? ""));
  revalidatePath("/settings/members");
}

export async function removeMemberAction(fd: FormData): Promise<void> {
  const { user, client } = await memberCtx();
  await removeMember(client.id, user, String(fd.get("user_id") ?? ""));
  revalidatePath("/settings/members");
}
