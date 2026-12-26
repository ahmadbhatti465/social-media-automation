import crypto from "node:crypto";

import { audit } from "./audit";
import { assertSeatAvailable } from "./runtime/capacity";
import { tx } from "./db";
import { appUrl } from "./team";
import { tOne } from "./tenant";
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

/** `emailed` is false when the email could not be sent, so the link has to be passed on by hand. */
export interface Invited { link: string; emailed: boolean }
interface InviteInput { clientId: string; actorId: string; email: string; clientName: string }

/** A client can be made the owner of a workspace the team runs for them, once. Nobody else can be invited as owner. */
export const needsOwner = async (clientId: string): Promise<boolean> =>
  !!(await tOne(clientId, `SELECT 1 FROM clients c WHERE c.id=$1 AND c.managed AND NOT EXISTS (SELECT 1 FROM memberships WHERE client_id=$1 AND role='owner')`, [clientId]));

export async function createOwnerInvite(i: InviteInput): Promise<Invited> {
  if (!(await needsOwner(i.clientId))) throw new Error("This workspace already has an owner.");
  return issueInvite({ ...i, role: "owner", appUrl: appUrl() });
}

export async function createInvite(input: InviteInput & { actorRole: string; role: string; appUrl: string }): Promise<Invited> {
  if (input.role === "owner" && roleRank(input.actorRole) >= roleRank("admin")) return createOwnerInvite(input);
  if (!assignableRoles(input.actorRole).includes(input.role as RoleName)) {
    throw new Error("You cannot grant that role.");
  }
  return issueInvite(input);
}

async function issueInvite(input: InviteInput & { role: string; appUrl: string }): Promise<Invited> {
  const email = input.email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("Enter a valid email.");
  if (await tOne(input.clientId, `SELECT 1 FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.client_id=$1 AND lower(u.email)=$2`, [input.clientId, email])) throw new Error("This person is already in the team.");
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
  const emailed = await sendEmail({
    to: email,
    subject: `You're invited to ${input.clientName}`,
    html: `<p>You've been invited to join <b>${input.clientName.replace(/</g, "&lt;")}</b> as ${input.role}.</p><p><a href="${link}">Accept invite</a> (expires in ${INVITE_TTL_DAYS} days)</p>`,
    text: `Accept your invite: ${link}`,
  }).then(() => true, (e) => { console.error("[invite] email failed", e); return false; });
  await audit({ clientId: input.clientId, actor: { type: "user", id: input.actorId }, action: "member.invite", target: email, meta: { role: input.role } });
  return { link, emailed };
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
    // A login that lives here moves to another workspace of theirs. With none left, it goes too.
    await db.query(`SELECT set_config('app.system','on',true)`);
    const other = (await db.query<{ client_id: string; role: string }>(`SELECT client_id, role FROM memberships WHERE user_id=$1 ORDER BY created_at LIMIT 1`, [userId])).rows[0];
    if (other) await db.query(`UPDATE users SET client_id=$3, role=$4 WHERE id=$1 AND client_id=$2`, [userId, clientId, other.client_id, other.role]);
    else await db.query(`DELETE FROM users WHERE id=$1 AND client_id=$2`, [userId, clientId]);
  });
  await audit({ clientId, actor: { type: "user", id: actor.id }, action: "member.remove", target: userId });
}

/** `hasLogin`: they already use the app, so they sign in instead of choosing a password. */
export interface InvitePreview { clientName: string; email: string; role: string; hasLogin: boolean }

export async function previewInvite(token: string): Promise<InvitePreview | null> {
  return tx(async (db) => {
    await db.query(`SELECT set_config('app.invite_lookup','on',true)`);
    const r = await db.query<{ name: string; email: string; role: string; has_login: boolean }>(
      `SELECT c.name, i.email, i.role, EXISTS (SELECT 1 FROM users u WHERE lower(u.email)=lower(i.email)) AS has_login FROM invites i JOIN clients c ON c.id=i.client_id
        WHERE i.token_hash=$1 AND i.accepted_at IS NULL AND i.expires_at > now()`, [hashInviteToken(token)]);
    const row = r.rows[0];
    return row ? { clientName: row.name, email: row.email, role: row.role, hasLogin: row.has_login } : null;
  });
}

export type AcceptResult = { ok: true; userId: string; clientId: string } | { ok: false; error: string };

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
    return { ok: true, ...out };
  } catch (err) {
    if (err instanceof Error && err.message === "exists") return { ok: false, error: "An account with this email already exists. Sign in instead." };
    console.error("[invite] accept failed", err);
    return { ok: false, error: "Could not accept the invite." };
  }
}

/** Adds the workspace to a login that exists. The caller has checked who they are; the invite must be for that address. */
export async function joinWithInvite(token: string, userId: string): Promise<AcceptResult> {
  const clientId = await tx(async (db) => {
    await db.query(`SELECT set_config('app.invite_lookup','on',true)`);
    const inv = (await db.query<{ client_id: string; role: string }>(
      `UPDATE invites SET accepted_at = now()
        WHERE token_hash=$1 AND accepted_at IS NULL AND expires_at > now()
          AND lower(email) = (SELECT lower(email) FROM users WHERE id=$2)
        RETURNING client_id, role`, [hashInviteToken(token), userId])).rows[0];
    if (!inv) return null;
    await setTenant(db, inv.client_id);
    // Already in the team: keep the role they have.
    await db.query(`INSERT INTO memberships (user_id, client_id, role) VALUES ($1,$2,$3) ON CONFLICT (user_id, client_id) DO NOTHING`, [userId, inv.client_id, inv.role]);
    return inv.client_id;
  });
  if (!clientId) return { ok: false, error: "This invite is for another address, or has expired." };
  await audit({ clientId, actor: { type: "user", id: userId }, action: "member.join" });
  return { ok: true, userId, clientId };
}
