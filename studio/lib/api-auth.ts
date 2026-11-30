import crypto from "node:crypto";

export function json(data: unknown, init?: ResponseInit): Response {
  return Response.json(data, init);
}

export function fail(message: string, status = 400): Response {
  return Response.json({ error: message }, { status });
}

/** n8n and other services authenticate with the shared STUDIO_API_KEY. */
export function checkApiKey(req: Request): Response | null {
  const expected = process.env.STUDIO_API_KEY || "";
  if (!expected) return null;

  const header =
    req.headers.get("x-api-key") ||
    (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");

  if (!header) return fail("missing api key", 401);
  const a = Buffer.from(header);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return fail("invalid api key", 401);
  }
  return null;
}

export async function readJson<T>(req: Request): Promise<T> {
  try {
    return (await req.json()) as T;
  } catch {
    return {} as T;
  }
}
