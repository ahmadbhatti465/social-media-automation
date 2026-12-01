import crypto from "node:crypto";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";

import { one, sql } from "./db";
import type { SessionUser } from "./types";

const COOKIE = "rea_session";
const TTL_DAYS = 7;
const SECRET = process.env.AUTH_SECRET || "dev-only-secret-change-me";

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

export async function getSessionUser(): Promise<SessionUser | null> {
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

export async function setSessionCookie(userId: string): Promise<void> {
  const store = await cookies();
  store.set(COOKIE, createSessionToken(userId), sessionCookieOptions());
}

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
}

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

/** Owner sees everything; client users are scoped to their client_id. */
export function scopedClientId(user: SessionUser): string | null {
  return user.role === "owner" ? null : user.client_id;
}
