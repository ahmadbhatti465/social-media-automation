import crypto from "node:crypto";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";

import { audit } from "./audit";
import { one, sql, tx } from "./db";
import { sendEmail } from "./email";
import { APP_NAME } from "./brand";
import { packFor } from "./industries";
import { readProfile, type Profile } from "./profile";
import { hasRole, type RoleName } from "./rbac";
import {
  hashPassword,
  needsRehash,
  validatePassword,
  verifyPassword,
} from "./password";
import { activeSupportSession, SUPPORT_COOKIE, SUPPORT_MINUTES } from "./platform/support";
import { sign, signatureOk } from "./secret";
import { tOne } from "./tenant";
import type { SessionUser } from "./types";
import { insertWorkspace, roleIn } from "./workspaces";

const COOKIE = "rea_session";
/** Which of their workspaces a person is working in. Scripts can read it, so an old tab can tell that it is out of date. */
export const WORKSPACE_COOKIE = "rea_workspace";
const TTL_DAYS = 7;

/**
 * A valid scrypt hash used only to keep failed sign-ins roughly constant-time
 * when the email does not exist. The value is never accepted as a password.
 */
const DUMMY_HASH =
  "scrypt$16384$8$1$WGVBAzBhUoZx9NPFxxfp7A$u09qOhlFceZJVPQ84uvGPM9bONJeqJvZkrx9WESEFfHoirnDbo3pNq_zViFoSdDO4eHS7nN4vqgdBgk6lXq0FA";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** `epoch` is the user's session_epoch: raising it ends every session made before. */
export function createSessionToken(userId: string, epoch: number): string {
  const exp = Date.now() + TTL_DAYS * 24 * 60 * 60 * 1000;
  const payload = `${userId}.${epoch}.${exp}`;
  return `${payload}.${sign(payload)}`;
}

export function readSessionToken(token: string): { userId: string; epoch: number } | null {
  const parts = token.split(".");
  if (parts.length !== 4) return null;
  const [userId, epoch, exp, sig] = parts;
  if (!signatureOk(`${userId}.${epoch}.${exp}`, sig) || !(Number(exp) >= Date.now())) return null;
  return { userId, epoch: Number(epoch) };
}

// ── email verification (audit C4) ───────────────────────────────────────────
const VERIFY_TTL_MS = 48 * 60 * 60 * 1000;

/** A signed, self-contained email-verification token (no DB row needed). */
export function createEmailVerifyToken(userId: string): string {
  const exp = Date.now() + VERIFY_TTL_MS;
  const payload = `verify.${userId}.${exp}`;
  return `${userId}.${exp}.${sign(payload)}`;
}

export function readEmailVerifyToken(token: string): string | null {
  const [userId, exp, sig] = token.split(".");
  if (!userId || !exp || !sig) return null;
  const expected = sign(`verify.${userId}.${exp}`);
  if (sig.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
  if (Number(exp) < Date.now()) return null;
  return userId;
}

/** Marks the account verified. Returns the user's client_id, or null if invalid. */
export async function verifyEmail(token: string): Promise<string | null> {
  const userId = readEmailVerifyToken(token);
  if (!userId) return null;
  const row = await one<{ client_id: string | null }>(
    `UPDATE users SET email_verified_at = coalesce(email_verified_at, now()) WHERE id = $1 RETURNING client_id`,
    [userId],
  );
  return row ? row.client_id : null;
}

/**
 * True when the workspace may spend. In mock mode (local/dev/tests) it is always
 * true; in a live install at least one member must have a verified email.
 */
export async function isWorkspaceVerified(clientId: string): Promise<boolean> {
  if (process.env.MOCK_MODE === "true") return true;
  return !!(await tOne(clientId,
    `SELECT 1 FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.client_id = $1 AND u.email_verified_at IS NOT NULL LIMIT 1`, [clientId]));
}

/** The person who signed in, ignoring any support session. */
export async function getRealUser(): Promise<SessionUser | null> {
  const store = await cookies();
  const token = store.get(COOKIE)?.value;
  if (!token) return null;
  const s = readSessionToken(token);
  if (!s) return null;

  const user = await one<SessionUser>(
    `SELECT id, email, name, role, client_id FROM users WHERE id = $1 AND session_epoch = $2`,
    [s.userId, s.epoch],
  );
  return user;
}

export const workspaceValue = (userId: string, clientId: string) => `${clientId}.${sign(`workspace.${userId}.${clientId}`)}`;

/**
 * The person, in the workspace they chose. The cookie only remembers the choice: access
 * is looked up every time, so somebody who was removed is out on their next click.
 */
export async function inWorkspace(user: SessionUser, cookie: string | undefined): Promise<SessionUser> {
  const id = cookie?.split(".")[0] ?? "";
  if (!cookie || id === user.client_id) return user;
  const want = workspaceValue(user.id, id);
  if (cookie.length !== want.length || !crypto.timingSafeEqual(Buffer.from(cookie), Buffer.from(want))) return user;
  const role = await roleIn(user.id, id);
  return role ? { ...user, client_id: id, role: role as SessionUser["role"] } : user;
}

/** Opens another of the person's workspaces. False when they have no access to it. */
export async function openWorkspace(userId: string, clientId: string): Promise<boolean> {
  if (!(await roleIn(userId, clientId))) return false;
  (await cookies()).set(WORKSPACE_COOKIE, workspaceValue(userId, clientId), { ...sessionCookieOptions(), httpOnly: false });
  return true;
}

/**
 * Who the app should act as. During a support session a platform operator sees
 * the customer's workspace as a viewer; middleware.ts also refuses all writes.
 */
export async function getSessionUser(): Promise<SessionUser | null> {
  const real = await getRealUser();
  if (!real) return null;
  const store = await cookies();
  const user = await inWorkspace(real, store.get(WORKSPACE_COOKIE)?.value);
  const token = store.get(SUPPORT_COOKIE)?.value;
  if (!token) return user;
  const s = await activeSupportSession(token, user.id);
  // The cookie outlived its session: writes stay blocked until it is cleared, so say so.
  if (!s) return { ...user, support: { active: false, workspace: "", expires_at: "" } };
  return { ...user, role: "viewer", client_id: s.client_id, support: { active: true, workspace: s.client_name, expires_at: s.expires_at } };
}

export async function requireUser(): Promise<SessionUser> {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  return user;
}

export async function requireOwner(): Promise<SessionUser> {
  const user = await requireUser();
  if (user.role !== "owner") redirect("/approvals");
  return user;
}

/** Require at least `min` in the user's workspace; viewers are read-only. */
export async function requireRole(min: RoleName): Promise<SessionUser> {
  const user = await requireUser();
  if (!hasRole(user.role, min)) redirect("/approvals");
  return user;
}

export async function setSessionCookie(userId: string): Promise<void> {
  const user = await one<{ session_epoch: number }>(`SELECT session_epoch FROM users WHERE id = $1`, [userId]);
  if (!user) return;
  const store = await cookies();
  store.set(COOKIE, createSessionToken(userId, user.session_epoch), sessionCookieOptions());
  store.delete(SUPPORT_COOKIE);
}

export const supportCookieOptions = () => ({ ...sessionCookieOptions(), maxAge: SUPPORT_MINUTES * 60 });

export function sessionCookieOptions() {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    // Works both behind Caddy TLS and on http://localhost during a local run.
    secure: (process.env.APP_URL || "").startsWith("https://"),
    path: "/",
    maxAge: TTL_DAYS * 24 * 60 * 60,
  };
}

export async function clearSessionCookie(): Promise<void> {
  const store = await cookies();
  store.delete(COOKIE);
  store.delete(WORKSPACE_COOKIE);
  store.delete(SUPPORT_COOKIE);
}

// ── account creation + sign-in ─────────────────────────────────────────────

export type SignupError =
  | "name"
  | "email"
  | "password"
  | "password-match"
  | "company"
  | "profile"
  | "terms"
  | "exists"
  | "server";

export type SigninError = "credentials" | "unavailable";

export type AuthResult<TError extends string> =
  | { ok: true; user: SessionUser }
  | { ok: false; code: TError };

export interface SignupInput {
  name: string;
  email: string;
  password: string;
  confirm: string;
  company?: string;
  profile: Partial<Profile>;
  /** The version of the terms on the form. Undefined for accounts not made through the sign-up form. */
  terms?: string;
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function isValidEmail(email: string): boolean {
  return email.length <= 254 && EMAIL_RE.test(email);
}

/**
 * Create a client workspace and its first owner account in one transaction.
 * A brand-new account can never be left half-created.
 */
export async function signUp(input: SignupInput): Promise<AuthResult<SignupError>> {
  const name = input.name.trim().replace(/\s+/g, " ");
  const email = normalizeEmail(input.email);
  const companyRaw = (input.company || "").trim();

  if (name.length < 2 || name.length > 80) {
    return { ok: false, code: "name" };
  }
  if (!isValidEmail(email)) {
    return { ok: false, code: "email" };
  }
  const passwordCheck = validatePassword(input.password);
  if (!passwordCheck.ok) {
    return { ok: false, code: "password" };
  }
  if (input.password !== input.confirm) {
    return { ok: false, code: "password-match" };
  }
  if (companyRaw.length > 120) {
    return { ok: false, code: "company" };
  }
  const company = companyRaw;
  let profile: Profile;
  try { profile = readProfile(input.profile); } catch { return { ok: false, code: "profile" }; }
  const pack = packFor(profile.industry);

  const existing = await one<{ id: string }>(
    `SELECT id FROM users WHERE lower(email) = lower($1)`,
    [email],
  );
  if (existing) return { ok: false, code: "exists" };

  const passwordHash = await hashPassword(input.password);

  try {
    const user = await tx(async (db) => {
      const clientId = await insertWorkspace(db, {
        // An agent sells under their own name; any other workspace is the business itself.
        name: pack.hasListings ? name : company || name, company, slugFrom: company || name || email.split("@")[0], profile,
      });

      // New accounts start unverified in live installs; mock/dev is auto-verified.
      const verifiedAt = process.env.MOCK_MODE === "true" ? new Date() : null;
      const userRow = await db.query<SessionUser>(
        `INSERT INTO users (client_id, email, name, role, password_hash, email_verified_at, terms_version, terms_accepted_at)
         VALUES ($1, $2, $3, 'owner', $4, $5, $6, CASE WHEN $6 <> '' THEN now() END)
         RETURNING id, email, name, role, client_id`,
        [clientId, email, name, passwordHash, verifiedAt, input.terms ?? ""],
      );
      const created = userRow.rows[0];
      if (!created) throw new Error("user insert returned no row");
      // memberships has tenant RLS: set the tenant for this transaction first.
      await db.query(`SELECT set_config('app.client_id', $1, true)`, [clientId]);
      await db.query(
        `INSERT INTO memberships (user_id, client_id, role) VALUES ($1, $2, 'owner')`,
        [created.id, clientId],
      );
      return created;
    });

    await audit({
      clientId: user.client_id,
      actor: { type: "user", id: user.id },
      action: "auth.signup",
    });

    // Live installs: send a verification link. Failure to send must not fail the
    // signup (the user can request a resend), so this is best-effort.
    if (process.env.MOCK_MODE !== "true") {
      try {
        const base = (process.env.APP_URL || "").replace(/\/$/, "");
        const link = `${base}/api/auth/verify?token=${encodeURIComponent(createEmailVerifyToken(user.id))}`;
        await sendEmail({
          to: user.email,
          subject: "Confirm your email to get started",
          html: `<p>Welcome to ${APP_NAME}.</p><p>Confirm your email to activate your account:</p><p><a href="${link}">Verify my email</a></p><p>This link expires in 48 hours.</p>`,
          text: `Confirm your email to activate your account: ${link} (expires in 48 hours)`,
        });
      } catch (e) {
        console.error("[auth] verification email failed", e);
      }
    }
    return { ok: true, user };
  } catch (err) {
    const dbError = err as { code?: string; constraint?: string };
    // Unique violation: the email was claimed between our check and insert.
    if (dbError.code === "23505" && (dbError.constraint || "").includes("email")) {
      return { ok: false, code: "exists" };
    }
    console.error("[auth] signup failed", err);
    return { ok: false, code: "server" };
  }
}

/**
 * Verify email + password. Always performs one scrypt comparison, even when
 * the account does not exist, so response time does not reveal valid emails.
 */
export async function signIn(
  emailInput: string,
  password: string,
): Promise<AuthResult<SigninError>> {
  const email = normalizeEmail(emailInput);
  if (!isValidEmail(email) || !password) {
    await verifyPassword(password, DUMMY_HASH);
    return { ok: false, code: "credentials" };
  }

  const row = await one<SessionUser & { password_hash: string | null }>(
    `SELECT id, email, name, role, client_id, password_hash
       FROM users
      WHERE lower(email) = lower($1)`,
    [email],
  );

  const stored = row?.password_hash || null;
  const valid = await verifyPassword(password, stored || DUMMY_HASH);
  if (!row || !stored || !valid) {
    return { ok: false, code: "credentials" };
  }

  // Transparently upgrade hashes when the cost parameters change.
  if (needsRehash(stored)) {
    const next = await hashPassword(password);
    await sql(`UPDATE users SET password_hash = $2 WHERE id = $1`, [row.id, next]);
  }
  await sql(`UPDATE users SET last_login_at = now() WHERE id = $1`, [row.id]);
  await purgeExpiredLoginTokens();
  await audit({
    clientId: row.client_id,
    actor: { type: "user", id: row.id },
    action: "auth.login",
  });

  return {
    ok: true,
    user: {
      id: row.id,
      email: row.email,
      name: row.name,
      role: row.role,
      client_id: row.client_id,
    },
  };
}

// ── one-time links: sign-in, and password reset ───────────────────────────
type LinkPurpose = "login" | "reset";

/** The table holds only this, so reading it does not let anyone in. */
const hashToken = (token: string) => crypto.createHash("sha256").update(token).digest("hex");

export async function createLoginToken(email: string, purpose: LinkPurpose = "login"): Promise<string | null> {
  const user = await one<{ id: string }>(
    `SELECT id FROM users WHERE lower(email) = lower($1)`,
    [email.trim()],
  );
  if (!user) return null;

  const token = crypto.randomBytes(32).toString("hex");
  await sql(
    `INSERT INTO login_tokens (user_id, token, purpose, expires_at)
     VALUES ($1, $2, $3, now() + interval '30 minutes')`,
    [user.id, hashToken(token), purpose],
  );
  return token;
}

/** Uses the link up. Opening it also proves the address, so it counts as verified. */
export async function consumeLoginToken(token: string, purpose: LinkPurpose = "login"): Promise<string | null> {
  const row = await one<{ user_id: string }>(
    `UPDATE login_tokens SET used_at = now()
      WHERE token = $1 AND purpose = $2 AND used_at IS NULL AND expires_at > now()
      RETURNING user_id`,
    [hashToken(token), purpose],
  );
  if (!row) return null;
  await sql(`UPDATE users SET email_verified_at = coalesce(email_verified_at, now()) WHERE id = $1`, [row.user_id]);
  return row.user_id;
}

/** Whether a reset link still works, without using it up. */
export async function resetTokenValid(token: string): Promise<boolean> {
  return !!(await one(`SELECT 1 FROM login_tokens WHERE token = $1 AND purpose = 'reset' AND used_at IS NULL AND expires_at > now()`, [hashToken(token)]));
}

// ── passwords and sessions ─────────────────────────────────────────────────
export type PasswordError = "password" | "password-match" | "current" | "expired";

/** Saves the new password and ends every session and unused link, in case someone else had one. */
async function setPassword(userId: string, password: string, action: string): Promise<void> {
  const hash = await hashPassword(password);
  await sql(`UPDATE users SET password_hash = $2, session_epoch = session_epoch + 1 WHERE id = $1`, [userId, hash]);
  await sql(`DELETE FROM login_tokens WHERE user_id = $1`, [userId]);
  const u = await one<{ client_id: string | null }>(`SELECT client_id FROM users WHERE id = $1`, [userId]);
  await audit({ clientId: u?.client_id ?? null, actor: { type: "user", id: userId }, action });
}

const passwordProblem = (password: string, confirm: string): PasswordError | null =>
  !validatePassword(password).ok ? "password" : password !== confirm ? "password-match" : null;

export async function resetPassword(token: string, password: string, confirm: string): Promise<{ userId: string } | { code: PasswordError }> {
  const code = passwordProblem(password, confirm); // checked first, so a typo does not use up the link
  if (code) return { code };
  const userId = await consumeLoginToken(token, "reset");
  if (!userId) return { code: "expired" };
  await setPassword(userId, password, "auth.password_reset");
  return { userId };
}

export async function changePassword(userId: string, current: string, password: string, confirm: string): Promise<PasswordError | null> {
  const row = await one<{ password_hash: string | null }>(`SELECT password_hash FROM users WHERE id = $1`, [userId]);
  if (!row || !(await verifyPassword(current, row.password_hash || DUMMY_HASH)) || !row.password_hash) return "current";
  const code = passwordProblem(password, confirm);
  if (code) return code;
  await setPassword(userId, password, "auth.password_change");
  return null;
}

export async function signOutEverywhere(user: SessionUser): Promise<void> {
  await sql(`UPDATE users SET session_epoch = session_epoch + 1 WHERE id = $1`, [user.id]);
  await audit({ clientId: user.client_id, actor: { type: "user", id: user.id }, action: "auth.sign_out_everywhere" });
}

/** Delete expired and already-used login tokens to keep the table small. */
export async function purgeExpiredLoginTokens(): Promise<void> {
  await sql(
    `DELETE FROM login_tokens
      WHERE used_at IS NOT NULL OR expires_at <= now()`,
  );
}
