import crypto from "node:crypto";

export function json(data: unknown, init?: ResponseInit): Response {
  return Response.json(data, init);
}

export function fail(message: string, status = 400): Response {
  return Response.json({ error: message }, { status });
}

function timingSafeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

/**
 * n8n and other internal services authenticate with the shared STUDIO_API_KEY.
 * In production an unset key fails closed instead of silently opening the API.
 */
export function checkApiKey(req: Request): Response | null {
  const expected = process.env.STUDIO_API_KEY || "";
  if (!expected) {
    if (process.env.NODE_ENV === "production") {
      return fail("STUDIO_API_KEY is not configured", 503);
    }
    return null;
  }

  const header =
    req.headers.get("x-api-key") ||
    (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");

  if (!header) return fail("missing api key", 401);
  if (!timingSafeEqual(header, expected)) return fail("invalid api key", 401);
  return null;
}

/**
 * Third-party webhooks (Vapi, Postiz, Twilio) send their own shared secret.
 * Accept either `?secret=`, `x-webhook-secret`, `x-vapi-secret`, or the normal
 * `x-api-key` header, and compare against the named env var.
 */
export function checkWebhook(
  req: Request,
  envName: string,
  extraHeaders: string[] = [],
): Response | null {
  const expected = process.env[envName] || "";
  const production = process.env.NODE_ENV === "production";
  if (!expected) {
    // In production a webhook without its own shared secret fails closed;
    // do not silently fall back to the platform API key.
    if (production) {
      return fail(`${envName} is not configured`, 503);
    }
    // Non-production: fall back to the platform API key so a relay through
    // n8n still works while webhook secrets are being provisioned.
    return checkApiKey(req);
  }

  const url = new URL(req.url);
  const header =
    url.searchParams.get("secret") ||
    extraHeaders
      .map((name) => req.headers.get(name))
      .find((value): value is string => Boolean(value)) ||
    req.headers.get("x-webhook-secret") ||
    req.headers.get("x-api-key") ||
    (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");

  if (!header) return fail("missing webhook secret", 401);
  if (!timingSafeEqual(header, expected)) return fail("invalid webhook secret", 401);
  return null;
}

export async function readJson<T>(req: Request): Promise<T> {
  try {
    return (await req.json()) as T;
  } catch {
    return {} as T;
  }
}
