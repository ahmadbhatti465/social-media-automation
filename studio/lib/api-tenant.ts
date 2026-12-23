import crypto from "node:crypto";

import { fail } from "./api-auth";
import { audit } from "./audit";
import { hasScope, parseKey, verifyKeyHash, type Scope } from "./api-keys";
import { tx } from "./db";

/**
 * Tenant resolved from a verified per-tenant API key. Keyed by the Request so
 * `clientFor()` can pick it up without re-verifying and without trusting any
 * caller-supplied `?client=` / body.client value.
 */
const resolved = new WeakMap<Request, { clientId: string; keyId: string }>();

export function authenticatedKeyId(req: Request): string | null {
  return resolved.get(req)?.keyId ?? null;
}

export function authenticatedTenant(req: Request): string | null {
  return resolved.get(req)?.clientId ?? null;
}

function presentedKey(req: Request): string {
  return (
    req.headers.get("x-api-key") ||
    (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "")
  ).trim();
}

function timingSafe(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

/**
 * Authenticate an API request. Accepts, in order:
 *  1. a per-tenant key (`gk_...`) — verified against the DB, scope-checked,
 *     and binds the request to exactly one tenant;
 *  2. the legacy global STUDIO_API_KEY (internal n8n), unless
 *     LEGACY_API_KEY_ENABLED=false. It may name any tenant via ?client=.
 * Returns a Response to send on failure, or null on success.
 */
export async function checkApiAuth(
  req: Request,
  scope: Scope = "read",
): Promise<Response | null> {
  const key = presentedKey(req);
  if (!key) {
    // Dev convenience (matches legacy behaviour): no key configured, no key sent.
    if (!process.env.STUDIO_API_KEY && process.env.NODE_ENV !== "production") return null;
    return fail("missing api key", 401);
  }

  const parsed = parseKey(key);
  if (parsed) {
    const row = await tx(async (db) => {
      await db.query(`SELECT set_config('app.key_lookup', 'on', true)`);
      const r = await db.query<{
        id: string;
        client_id: string;
        key_hash: string;
        scopes: string[];
        status: string;
      }>(
        `SELECT k.id, k.client_id, k.key_hash, k.scopes, c.status
           FROM api_keys k JOIN clients c ON c.id = k.client_id
          WHERE k.prefix = $1 AND k.revoked_at IS NULL
            AND (k.expires_at IS NULL OR k.expires_at > now())`,
        [parsed.prefix],
      );
      return r.rows[0] ?? null;
    });
    if (!row || !verifyKeyHash(key, row.key_hash)) return fail("invalid api key", 401);
    if (row.status !== "active") return fail("workspace is not active", 403);
    if (!hasScope(row.scopes, scope)) return fail(`key lacks scope: ${scope}`, 403);

    resolved.set(req, { clientId: row.client_id, keyId: row.id });
    // Best-effort usage stamp; never blocks the request.
    void tx(async (db) => {
      await db.query(`SELECT set_config('app.client_id', $1, true)`, [row.client_id]);
      await db.query(`UPDATE api_keys SET last_used_at = now() WHERE id = $1`, [row.id]);
    }).catch(() => undefined);
    void audit({
      clientId: row.client_id,
      actor: { type: "api_key", id: row.id },
      action: "api.request",
      target: `${req.method} ${new URL(req.url).pathname}`,
    });
    return null;
  }

  // Legacy global key.
  if (process.env.LEGACY_API_KEY_ENABLED === "false") return fail("invalid api key", 401);
  const expected = process.env.STUDIO_API_KEY || "";
  if (!expected) {
    if (process.env.NODE_ENV === "production") {
      return fail("STUDIO_API_KEY is not configured", 503);
    }
    return null;
  }
  return timingSafe(key, expected) ? null : fail("invalid api key", 401);
}
