import crypto from "node:crypto";

/**
 * Per-tenant API keys: `gk_<prefix>_<secret>`.
 *  - `prefix` (10 hex chars) is a non-secret lookup handle stored in clear.
 *  - `secret` (32 random bytes) is never stored; we keep SHA-256(full key).
 * The secret has 256 bits of entropy, so a fast hash is appropriate here.
 */
export const KEY_PREFIX = "gk";

export const SCOPES = ["read", "write", "approve", "agents:run", "usage:read"] as const;
export type Scope = (typeof SCOPES)[number];

export interface GeneratedKey {
  key: string; // plaintext, shown once
  prefix: string;
  hash: string;
}

export function hashKey(key: string): string {
  return crypto.createHash("sha256").update(key).digest("hex");
}

export function generateKey(): GeneratedKey {
  const prefix = crypto.randomBytes(5).toString("hex");
  const secret = crypto.randomBytes(32).toString("base64url");
  const key = `${KEY_PREFIX}_${prefix}_${secret}`;
  return { key, prefix, hash: hashKey(key) };
}

/** Returns the lookup prefix, or null if the string is not a tenant key. */
export function parseKey(raw: string): { prefix: string } | null {
  const m = /^gk_([0-9a-f]{10})_[A-Za-z0-9_-]{43}$/.exec(raw.trim());
  return m ? { prefix: m[1] } : null;
}

export function verifyKeyHash(key: string, storedHash: string): boolean {
  const a = Buffer.from(hashKey(key), "hex");
  const b = Buffer.from(storedHash, "hex");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function normalizeScopes(input: string[]): Scope[] {
  const out = input.filter((s): s is Scope => (SCOPES as readonly string[]).includes(s));
  return out.length ? Array.from(new Set(out)) : ["read"];
}

/** `write` implies `read`; otherwise scopes must match exactly. */
export function hasScope(granted: string[], needed: Scope): boolean {
  if (granted.includes(needed)) return true;
  return needed === "read" && granted.includes("write");
}
