import { checkApiAuth, authenticatedKeyId, authenticatedTenant } from "../api-tenant";
import type { Scope } from "../api-keys";
import { captureError } from "../ops/errors";
import { rateLimit } from "../rate-limit";

export const apiError = (status: number, code: string, message: string, headers?: HeadersInit) =>
  Response.json({ error: { code, message } }, { status, headers });

const PER_MINUTE = () => Number(process.env.PUBLIC_API_RATE_PER_MIN ?? 120);

export interface Auth { clientId: string; keyId: string }

/**
 * Public API auth: only per-tenant keys are accepted (never the legacy shared
 * key, never the dev bypass), the key must carry `scope`, and each key is
 * rate limited. Returns the tenant or a ready-made error response.
 */
export async function authPublic(req: Request, scope: Scope): Promise<Auth | Response> {
  const denied = await checkApiAuth(req, scope);
  if (denied) {
    const body = await denied.clone().json().catch(() => ({ error: "unauthorized" }));
    const msg = typeof body?.error === "string" ? body.error : "unauthorized";
    return apiError(denied.status, denied.status === 403 ? "forbidden" : "unauthorized", msg);
  }
  const clientId = authenticatedTenant(req), keyId = authenticatedKeyId(req);
  if (!clientId || !keyId) return apiError(401, "unauthorized", "a workspace API key (gk_…) is required");
  const rl = await rateLimit(`pub:${keyId}`, PER_MINUTE(), 60_000);
  if (!rl.ok) return apiError(429, "rate_limited", "too many requests", { "retry-after": String(rl.retryAfterSeconds) });
  return { clientId, keyId };
}

export const isResponse = (v: unknown): v is Response => v instanceof Response;

export const isUuid = (s: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);

/** Maps thrown domain errors to API errors without leaking internals. */
export function mapError(e: unknown): Response {
  const m = e instanceof Error ? e.message : "request failed";
  if (/not found/i.test(m)) return apiError(404, "not_found", m);
  if (/credits|payment|workspace is/i.test(m)) return apiError(402, "billing_blocked", m);
  if (/limit|Too many open|halted|paused/i.test(m)) return apiError(409, "capacity_or_state", m);
  if (/Describe the task|invalid/i.test(m)) return apiError(422, "invalid_request", m);
  console.error("[public-api]", m);
  void captureError(e, { source: "api", location: "public-api" });
  return apiError(500, "server_error", "internal error");
}

export const toIso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);
