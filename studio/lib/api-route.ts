import { fail } from "./api-auth";
import { authenticatedTenant } from "./api-tenant";
import { one } from "./db";
import type { Client } from "./types";

/**
 * Resolves the tenant for an API call. A workspace key names its own workspace;
 * a call with the shared key must name one (`?client=<slug>` or `client` in the
 * body). There is no default: guessing would run one customer's work, and bill
 * it, in another customer's workspace.
 */
export async function clientFor(
  req: Request,
  explicit?: string | null,
): Promise<Client> {
  // A per-tenant API key pins the request to its own workspace; any
  // caller-supplied slug / body.client is ignored.
  const pinned = authenticatedTenant(req);
  if (pinned) {
    const own = await one<Client>(`SELECT * FROM clients WHERE id = $1`, [pinned]);
    if (!own) throw new Error("workspace not found");
    return assertActive(own);
  }

  const url = new URL(req.url);
  const slug = (explicit || url.searchParams.get("client") || "").trim();
  if (!slug) throw new Error("no workspace named — pass ?client=<slug> or use a workspace API key");
  const found = await one<Client>(`SELECT * FROM clients WHERE slug = $1`, [slug]);
  if (!found) throw new Error("workspace not found");
  return assertActive(found);
}

/**
 * Audit finding H6: a suspended (paused/churned) workspace must not act through
 * the automation API. Interactive spend is gated separately by assertCanRun /
 * guardLegacySpend; this closes the same gate at the API-key / slug boundary.
 */
function assertActive(c: Client): Client {
  if (c.status !== "active") throw new Error(`workspace is ${c.status}`);
  return c;
}

/** Turns a thrown error into a 400 with a readable message (never a stack). */
export function apiError(err: unknown): Response {
  const message = err instanceof Error ? err.message : String(err);
  console.error("[api]", message);
  return fail(message.slice(0, 600), 400);
}

export function requireFound<T>(value: T | null, what: string): T {
  if (!value) throw new Error(`${what} not found`);
  return value;
}
