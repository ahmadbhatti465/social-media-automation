import { RateLimitedError } from "../agents/retry";
import { acquire, penalize, specFor } from "./bucket";
import { PlatformError, type Connection } from "./types";

export function parseRetryAfterMs(res: Response, now = Date.now()): number {
  const ra = res.headers.get("retry-after");
  if (ra) {
    const secs = Number(ra);
    if (Number.isFinite(secs)) return Math.max(1000, secs * 1000);
    const at = Date.parse(ra);
    if (Number.isFinite(at)) return Math.max(1000, at - now);
  }
  const reset = Number(res.headers.get("x-rate-limit-reset")); // X: epoch seconds
  if (Number.isFinite(reset) && reset > 0) return Math.max(1000, reset * 1000 - now);
  return 60_000;
}

export interface CallOpts {
  /** GETs are safe to retry on 5xx; POSTs are not (the platform may have acted). */
  safeToRetry?: boolean;
}

/**
 * Every platform call goes through here: per-connection token bucket, timeout,
 * 429 handling (shared block across workers) and error classification.
 * Network errors and 5xx on writes are "outcome unknown" and never auto-retried,
 * because retrying a write that actually landed would double-post.
 */
export async function platformFetch(
  conn: Pick<Connection, "clientId" | "platform">,
  url: string,
  init: RequestInit = {},
  opts: CallOpts = {},
): Promise<Response> {
  const key = `${conn.clientId}:${conn.platform}`;
  await acquire(key, specFor(conn.platform));
  const write = (init.method ?? "GET").toUpperCase() !== "GET";
  let res: Response;
  try {
    res = await fetch(url, { ...init, signal: init.signal ?? AbortSignal.timeout(20_000) });
  } catch (e) {
    throw new PlatformError(`${conn.platform} request failed (${(e as Error).message})${write ? " — outcome unknown, check the platform before retrying" : ""}`, {
      retryable: !write && !!opts.safeToRetry,
      outcomeUnknown: write,
    });
  }
  if (res.status === 429) {
    const ms = parseRetryAfterMs(res);
    await penalize(key, ms);
    throw new RateLimitedError(ms);
  }
  if (!res.ok) {
    const body = (await res.text().catch(() => "")).slice(0, 300);
    const server = res.status >= 500;
    throw new PlatformError(`${conn.platform} ${res.status}: ${body}${write && server ? " — outcome unknown, check the platform" : ""}`, {
      status: res.status,
      retryable: !write && server && !!opts.safeToRetry,
      outcomeUnknown: write && server,
    });
  }
  return res;
}

export const form = (o: Record<string, string>) => new URLSearchParams(o).toString();
