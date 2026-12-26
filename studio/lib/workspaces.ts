import crypto from "node:crypto";
import type { PoolClient } from "pg";

import { audit } from "./audit";
import { tx } from "./db";
import { packFor } from "./industries";
import { createOwnerInvite } from "./members";
import { recordPlatform, type Operator } from "./platform/admin";
import { readProfile, type Profile } from "./profile";
import { sMany, tOne } from "./tenant";

export interface Workspace { id: string; name: string; brokerage: string; industry: string; managed: boolean; status: string; role: string }

/** Everything this person may open. */
export const workspacesOf = (userId: string): Promise<Workspace[]> =>
  sMany<Workspace>(`SELECT c.id, c.name, c.brokerage, c.industry, c.managed, c.status, m.role
                      FROM memberships m JOIN clients c ON c.id=m.client_id WHERE m.user_id=$1 ORDER BY lower(c.name), c.id`, [userId]);

/** The person's role there, or null when they have no access. */
export async function roleIn(userId: string, clientId: string): Promise<string | null> {
  if (!/^[0-9a-f-]{36}$/i.test(clientId)) return null;
  return (await tOne<{ role: string }>(clientId, `SELECT role FROM memberships WHERE user_id=$1 AND client_id=$2`, [userId, clientId]))?.role ?? null;
}

export function slugify(value: string): string {
  const slug = value
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 44);
  return slug || "workspace";
}

export async function insertWorkspace(db: PoolClient, i: { name: string; company: string; slugFrom: string; profile: Profile; managed?: boolean; capUsd?: number }): Promise<string> {
  // A short random suffix keeps workspace slugs unique without exposing
  // sequential account numbers or requiring a retry loop.
  const slug = `${slugify(i.slugFrom)}-${crypto.randomBytes(4).toString("hex")}`;
  const brand = { voice: "warm, direct, never salesy", city: "", neighborhoods: [] as string[], pillars: packFor(i.profile.industry).pillars };
  const row = (await db.query<{ id: string }>(
    `INSERT INTO clients (slug, name, brokerage, brand_json, icp_json, country, currency, content_language, industry, timezone, managed)
     VALUES ($1, $2, $3, $4::jsonb, '{}'::jsonb, $5, $6, $7, $8, $9, $10) RETURNING id`,
    [slug, i.name, i.company, JSON.stringify(brand), i.profile.country, i.profile.currency, i.profile.content_language, i.profile.industry, i.profile.timezone, !!i.managed])).rows[0];
  if (!row) throw new Error("client insert returned no row");
  if (i.capUsd) await db.query(`UPDATE clients SET monthly_cost_cap_usd=$2 WHERE id=$1`, [row.id, i.capUsd]);
  return row.id;
}

export interface NewClient { name: string; email: string; capUsd: number; profile: Partial<Profile> }

/**
 * A workspace the team runs for a client. The person who adds it is its admin; the
 * client owns it once they accept the invite, which can also be sent later.
 */
export async function addClient(op: Operator, input: NewClient): Promise<{ id: string; name: string; link: string; emailed: boolean }> {
  const name = input.name.trim().replace(/\s+/g, " "), email = input.email.trim().toLowerCase();
  if (name.length < 2 || name.length > 80) throw new Error("Enter the client's business name, 2 to 80 characters.");
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("Enter a valid email, or leave it empty.");
  if (email === op.email.toLowerCase()) throw new Error("That is your own address. Use the client's, or leave it empty.");
  if (!(input.capUsd >= 1 && input.capUsd <= 10_000)) throw new Error("Set a monthly AI limit from 1 to 10,000 US dollars.");
  const profile = readProfile(input.profile);
  await recordPlatform(op, "client.add", { target: name });
  const id = await tx(async (db) => {
    await db.query(`SELECT set_config('app.system','on',true)`);
    // One at a time for each person, so pressing the button twice cannot make two.
    await db.query(`SELECT pg_advisory_xact_lock(hashtext('add-client'), hashtext($1))`, [op.id]);
    const same = await db.query(`SELECT 1 FROM memberships m JOIN clients c ON c.id=m.client_id WHERE m.user_id=$1 AND lower(c.name)=lower($2)`, [op.id, name]);
    if (same.rowCount) throw new Error(`You already have a client called ${name}.`);
    const cid = await insertWorkspace(db, { name, company: name, slugFrom: name, profile, managed: true, capUsd: input.capUsd });
    await db.query(`INSERT INTO memberships (user_id, client_id, role) VALUES ($1,$2,'admin')`, [op.id, cid]);
    return cid;
  });
  await audit({ clientId: id, actor: { type: "user", id: op.id }, action: "workspace.create", meta: { managed: true } });
  const invite = email ? await createOwnerInvite({ clientId: id, actorId: op.id, email, clientName: name }) : { link: "", emailed: false };
  return { id, name, ...invite };
}
