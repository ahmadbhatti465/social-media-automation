import crypto from "node:crypto";

import { audit } from "./audit";
import { assertSeatAvailable } from "./runtime/capacity";
import { tx } from "./db";
import { sendEmail } from "./email";
import { hashPassword, validatePassword } from "./password";
import { assignableRoles, roleRank, type RoleName } from "./rbac";

export const INVITE_TTL_DAYS = 7;

export function newInviteToken(): { token: string; hash: string } {
  const token = crypto.randomBytes(32).toString("base64url");
  return { token, hash: hashInviteToken(token) };
}
export const hashInviteToken = (t: string) => crypto.createHash("sha256").update(t).digest("hex");

export interface Member { user_id: string; email: string; name: string; role: string; last_login_at: string | null }
export interface InviteRow { id: string; email: string; role: string; expires_at: string; accepted_at: string | null }

const setTenant = (db: import("pg").PoolClient, clientId: string) =>
  db.query(`SELECT set_config('app.client_id', $1, true)`, [clientId]);

export async function listMembers(clientId: string): Promise<{ members: Member[]; invites: InviteRow[] }> {
  return tx(async (db) => {
    await setTenant(db, clientId);
    const members = (await db.query<Member>(
      `SELECT u.id AS user_id, u.email, u.name, m.role, u.last_login_at
         FROM memberships m JOIN users u ON u.id = m.user_id
        WHERE m.client_id = $1 ORDER BY m.created_at`, [clientId])).rows;
    const invites = (await db.query<InviteRow>(
      `SELECT id, email, role, expires_at, accepted_at FROM invites
        WHERE client_id = $1 AND accepted_at IS NULL AND expires_at > now()
        ORDER BY created_at DESC`, [clientId])).rows;
    return { members, invites };
  });
}

export async function createInvite(input: {
  clientId: string; actorId: string; actorRole: string; email: string; role: string; appUrl: string; clientName: string;
}): Promise<{ link: string }> {
  const email = input.email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("Enter a valid email.");
  if (!assignableRoles(input.actorRole).includes(input.role as RoleName)) {
    throw new Error("You cannot grant that role.");
  }
  await assertSeatAvailable(input.clientId);
  const { token, hash } = newInviteToken();
  await tx(async (db) => {
    await setTenant(db, input.clientId);
    await db.query(`DELETE FROM invites WHERE client_id=$1 AND lower(email)=$2 AND accepted_at IS NULL`, [input.clientId, email]);
    await db.query(
      `INSERT INTO invites (client_id, email, role, token_hash, invited_by, expires_at)
       VALUES ($1,$2,$3,$4,$5, now() + ($6 || ' days')::interval)`,
      [input.clientId, email, input.role, hash, input.actorId, String(INVITE_TTL_DAYS)],
    );
  });
  const link = `${input.appUrl.replace(/\/$/, "")}/invite/${token}`;
  await sendEmail({
    to: email,
    subject: `You're invited to ${input.clientName}`,
    html: `<p>You've been invited to join <b>${input.clientName.replace(/</g, "&lt;")}</b> as ${input.role}.</p><p><a href="${link}">Accept invite</a> (expires in ${INVITE_TTL_DAYS} days)</p>`,
    text: `Accept your invite: ${link}`,
  }).catch((e) => console.error("[invite] email failed", e));
  await audit({ clientId: input.clientId, actor: { type: "user", id: input.actorId }, action: "member.invite", target: email, meta: { role: input.role } });
  return { link };
}

export async function revokeInvite(clientId: string, id: string, actorId: string): Promise<void> {
  await tx(async (db) => {
    await setTenant(db, clientId);
    await db.query(`DELETE FROM invites WHERE id=$1 AND client_id=$2 AND accepted_at IS NULL`, [id, clientId]);
  });
  await audit({ clientId, actor: { type: "user", id: actorId }, action: "member.invite_revoke", target: id });
}

/** Changes a member's role. Cannot touch owners, equals-or-above, or yourself. */
export async function changeRole(clientId: string, actor: { id: string; role: string }, userId: string, role: string): Promise<void> {
  if (userId === actor.id) throw new Error("You cannot change your own role.");
  if (!assignableRoles(actor.role).includes(role as RoleName)) throw new Error("You cannot grant that role.");
  const before = await tx(async (db) => {
    await setTenant(db, clientId);
    const cur = (await db.query<{ role: string }>(`SELECT role FROM memberships WHERE user_id=$1 AND client_id=$2 FOR UPDATE`, [userId, clientId])).rows[0];
    if (!cur) throw new Error("Member not found.");
    if (roleRank(cur.role) >= roleRank(actor.role)) throw new Error("You cannot modify a member at or above your own role.");
    await db.query(`UPDATE memberships SET role=$3 WHERE user_id=$1 AND client_id=$2`, [userId, clientId, role]);
    await db.query(`UPDATE users SET role=$3 WHERE id=$1 AND client_id=$2`, [userId, clientId, role]);
    return cur.role;
  });
  await audit({ clientId, actor: { type: "user", id: actor.id }, action: "member.role_change", target: userId, meta: { from: before, to: role } });
}

export async function removeMember(clientId: string, actor: { id: string; role: string }, userId: string): Promise<void> {
  if (userId === actor.id) throw new Error("You cannot remove yourself.");
  await tx(async (db) => {
    await setTenant(db, clientId);
    const cur = (await db.query<{ role: string }>(`SELECT role FROM memberships WHERE user_id=$1 AND client_id=$2 FOR UPDATE`, [userId, clientId])).rows[0];
    if (!cur) throw new Error("Member not found.");
    if (roleRank(cur.role) >= roleRank(actor.role)) throw new Error("You cannot remove a member at or above your own role.");
    await db.query(`DELETE FROM memberships WHERE user_id=$1 AND client_id=$2`, [userId, clientId]);
    // Users are single-workspace today: removing access deletes the login.
    await db.query(`DELETE FROM users WHERE id=$1 AND client_id=$2`, [userId, clientId]);
  });
  await audit({ clientId, actor: { type: "user", id: actor.id }, action: "member.remove", target: userId });
}

export interface InvitePreview { clientName: string; email: string; role: string }

export async function previewInvite(token: string): Promise<InvitePreview | null> {
  return tx(async (db) => {
    await db.query(`SELECT set_config('app.invite_lookup','on',true)`);
    const r = await db.query<{ name: string; email: string; role: string }>(
      `SELECT c.name, i.email, i.role FROM invites i JOIN clients c ON c.id=i.client_id
        WHERE i.token_hash=$1 AND i.accepted_at IS NULL AND i.expires_at > now()`, [hashInviteToken(token)]);
    const row = r.rows[0];
    return row ? { clientName: row.name, email: row.email, role: row.role } : null;
  });
}

export type AcceptResult = { ok: true; userId: string } | { ok: false; error: string };

export async function acceptInvite(token: string, name: string, password: string): Promise<AcceptResult> {
  const pw = validatePassword(password);
  if (!pw.ok) return { ok: false, error: "Use at least 8 characters, including a letter and a number." };
  if (name.trim().length < 2) return { ok: false, error: "Enter your name." };
  const passwordHash = await hashPassword(password);
  try {
    const out = await tx(async (db) => {
      await db.query(`SELECT set_config('app.invite_lookup','on',true)`);
      // Atomically claim the invite so it can be used once.
      const inv = (await db.query<{ client_id: string; email: string; role: string }>(
        `UPDATE invites SET accepted_at = now()
          WHERE token_hash=$1 AND accepted_at IS NULL AND expires_at > now()
          RETURNING client_id, email, role`, [hashInviteToken(token)])).rows[0];
      if (!inv) return null;
      await setTenant(db, inv.client_id);
      const exists = (await db.query(`SELECT 1 FROM users WHERE lower(email)=lower($1)`, [inv.email])).rowCount;
      if (exists) throw new Error("exists");
      const u = (await db.query<{ id: string }>(
        `INSERT INTO users (client_id, email, name, role, password_hash) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
        [inv.client_id, inv.email, name.trim().slice(0, 80), inv.role, passwordHash])).rows[0];
      await db.query(`INSERT INTO memberships (user_id, client_id, role) VALUES ($1,$2,$3)`, [u.id, inv.client_id, inv.role]);
      return { userId: u.id, clientId: inv.client_id };
    });
    if (!out) return { ok: false, error: "This invite is invalid or has expired." };
    await audit({ clientId: out.clientId, actor: { type: "user", id: out.userId }, action: "member.join" });
    return { ok: true, userId: out.userId };
  } catch (err) {
    if (err instanceof Error && err.message === "exists") return { ok: false, error: "An account with this email already exists. Sign in instead." };
    console.error("[invite] accept failed", err);
    return { ok: false, error: "Could not accept the invite." };
  }
}
