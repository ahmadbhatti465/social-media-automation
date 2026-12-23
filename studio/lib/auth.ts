import crypto from "node:crypto";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";

import { audit } from "./audit";
import { one, sql, tx } from "./db";
import { hasRole, type RoleName } from "./rbac";
import {
  hashPassword,
  needsRehash,
  validatePassword,
  verifyPassword,
} from "./password";
import { activeSupportSession, SUPPORT_COOKIE, SUPPORT_MINUTES } from "./platform/support";
import type { SessionUser } from "./types";

const COOKIE = "rea_session";
const TTL_DAYS = 7;
const SECRET = process.env.AUTH_SECRET || "dev-only-secret-change-me";

/**
 * A valid scrypt hash used only to keep failed sign-ins roughly constant-time
 * when the email does not exist. The value is never accepted as a password.
 */
const DUMMY_HASH =
  "scrypt$16384$8$1$WGVBAzBhUoZx9NPFxxfp7A$u09qOhlFceZJVPQ84uvGPM9bONJeqJvZkrx9WESEFfHoirnDbo3pNq_zViFoSdDO4eHS7nN4vqgdBgk6lXq0FA";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function sign(payload: string): string {
  return crypto.createHmac("sha256", SECRET).update(payload).digest("base64url");
}

export function createSessionToken(userId: string): string {
  const exp = Date.now() + TTL_DAYS * 24 * 60 * 60 * 1000;
  const payload = `${userId}.${exp}`;
  return `${payload}.${sign(payload)}`;
}

export function readSessionToken(token: string): string | null {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [userId, exp, sig] = parts;
  const expected = sign(`${userId}.${exp}`);
  if (
    sig.length !== expected.length ||
    !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))
  ) {
    return null;
  }
  if (Number(exp) < Date.now()) return null;
  return userId;
}

/** The person who signed in, ignoring any support session. */
export async function getRealUser(): Promise<SessionUser | null> {
  const store = await cookies();
  const token = store.get(COOKIE)?.value;
  if (!token) return null;
  const userId = readSessionToken(token);
  if (!userId) return null;

  const user = await one<SessionUser>(
    `SELECT id, email, name, role, client_id FROM users WHERE id = $1`,
    [userId],
  );
  return user;
}

/**
 * Who the app should act as. During a support session a platform operator sees
 * the customer's workspace as a viewer; middleware.ts also refuses all writes.
 */
export async function getSessionUser(): Promise<SessionUser | null> {
  const user = await getRealUser();
  if (!user) return null;
  const token = (await cookies()).get(SUPPORT_COOKIE)?.value;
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
  const store = await cookies();
  store.set(COOKIE, createSessionToken(userId), sessionCookieOptions());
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
  store.delete(SUPPORT_COOKIE);
}

// ── account creation + sign-in ─────────────────────────────────────────────

export type SignupError =
  | "name"
  | "email"
  | "password"
  | "password-match"
  | "company"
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
  city?: string;
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function isValidEmail(email: string): boolean {
  return email.length <= 254 && EMAIL_RE.test(email);
}

function slugify(value: string): string {
  const slug = value
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 44);
  return slug || "workspace";
}

/**
 * Create a client workspace and its first owner account in one transaction.
 * A brand-new account can never be left half-created.
 */
export async function signUp(input: SignupInput): Promise<AuthResult<SignupError>> {
  const name = input.name.trim().replace(/\s+/g, " ");
  const email = normalizeEmail(input.email);
  const companyRaw = (input.company || "").trim();
  const city = (input.city || "").trim().slice(0, 80);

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

  const existing = await one<{ id: string }>(
    `SELECT id FROM users WHERE lower(email) = lower($1)`,
    [email],
  );
  if (existing) return { ok: false, code: "exists" };

  const passwordHash = await hashPassword(input.password);

  try {
    const user = await tx(async (db) => {
      // A short random suffix keeps workspace slugs unique without exposing
      // sequential account numbers or requiring a retry loop.
      const base = slugify(company || name || email.split("@")[0]);
      const slug = `${base}-${crypto.randomBytes(4).toString("hex")}`;
      const brand = {
        voice: "warm, direct, never salesy",
        city,
        neighborhoods: [] as string[],
        pillars: [
          "market stats",
          "neighborhood spotlight",
          "buyer education",
          "seller education",
          "just sold",
          "personal brand",
          "faq",
        ],
        equal_housing: true,
      };

      const clientRow = await db.query<{ id: string }>(
        `INSERT INTO clients (slug, name, brokerage, brand_json, icp_json)
         VALUES ($1, $2, $3, $4::jsonb, '{}'::jsonb)
         RETURNING id`,
        [slug, name, company, JSON.stringify(brand)],
      );
      const clientId = clientRow.rows[0]?.id;
      if (!clientId) throw new Error("client insert returned no row");

      const userRow = await db.query<SessionUser>(
        `INSERT INTO users (client_id, email, name, role, password_hash)
         VALUES ($1, $2, $3, 'owner', $4)
         RETURNING id, email, name, role, client_id`,
        [clientId, email, name, passwordHash],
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

// ── one-time sign-in links (fallback for passwordless / legacy accounts) ───

export async function createLoginToken(email: string): Promise<string | null> {
  const user = await one<{ id: string }>(
    `SELECT id FROM users WHERE lower(email) = lower($1)`,
    [email.trim()],
  );
  if (!user) return null;

  const token = crypto.randomBytes(32).toString("hex");
  await sql(
    `INSERT INTO login_tokens (user_id, token, expires_at)
     VALUES ($1, $2, now() + interval '30 minutes')`,
    [user.id, token],
  );
  return token;
}

export async function consumeLoginToken(token: string): Promise<string | null> {
  const row = await one<{ id: string; user_id: string }>(
    `UPDATE login_tokens
        SET used_at = now()
      WHERE token = $1 AND used_at IS NULL AND expires_at > now()
      RETURNING id, user_id`,
    [token],
  );
  return row?.user_id ?? null;
}

/** Delete expired and already-used login tokens to keep the table small. */
export async function purgeExpiredLoginTokens(): Promise<void> {
  await sql(
    `DELETE FROM login_tokens
      WHERE used_at IS NOT NULL OR expires_at <= now()`,
  );
}
