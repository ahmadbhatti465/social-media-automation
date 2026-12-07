/**
 * Small fixed-window rate limiter for authentication endpoints.
 *
 * The Studio runs as a single container in this stack, so an in-process map is
 * enough to stop password guessing and signup spam without adding Redis as a
 * hard dependency. The map is shared across dev hot reloads via globalThis.
 */

interface Bucket {
  count: number;
  resetAt: number;
}

declare global {
  // eslint-disable-next-line no-var
  var __reaRateBuckets: Map<string, Bucket> | undefined;
}

const buckets = global.__reaRateBuckets ?? new Map<string, Bucket>();
if (process.env.NODE_ENV !== "production") global.__reaRateBuckets = buckets;

// Keep the map from growing without bound if an attacker rotates identifiers.
const MAX_BUCKETS = 10_000;

export interface RateLimitResult {
  ok: boolean;
  retryAfterSeconds: number;
}

export function rateLimit(
  key: string,
  limit: number,
  windowMs: number,
): RateLimitResult {
  const now = Date.now();
  const existing = buckets.get(key);

  if (!existing || existing.resetAt <= now) {
    if (buckets.size >= MAX_BUCKETS) buckets.clear();
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return { ok: true, retryAfterSeconds: 0 };
  }

  existing.count += 1;
  if (existing.count > limit) {
    return {
      ok: false,
      retryAfterSeconds: Math.max(1, Math.ceil((existing.resetAt - now) / 1000)),
    };
  }
  return { ok: true, retryAfterSeconds: 0 };
}

export function resetRateLimit(key: string): void {
  buckets.delete(key);
}
