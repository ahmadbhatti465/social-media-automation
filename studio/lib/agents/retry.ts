import { createHash } from "node:crypto";

export function idempotencyKey(goalId: string, postId: string, platform: string, scheduledAt: Date | string): string {
  const at = typeof scheduledAt === "string" ? scheduledAt : scheduledAt.toISOString();
  return createHash("sha256").update([goalId, postId, platform, at].join("|")).digest("hex");
}

export class RateLimitedError extends Error {
  constructor(public retryAfterMs?: number) {
    super("rate limited");
  }
}

/** Exponential backoff with full jitter; honors a server Retry-After when larger. */
export function backoffMs(attempt: number, opts: { baseMs?: number; maxMs?: number; retryAfterMs?: number; rand?: () => number } = {}): number {
  const { baseMs = 1000, maxMs = 5 * 60_000, retryAfterMs = 0, rand = Math.random } = opts;
  const exp = Math.min(maxMs, baseMs * 2 ** Math.max(0, attempt));
  return Math.max(retryAfterMs, Math.floor(rand() * exp));
}

export async function withRetry<T>(
  fn: (attempt: number) => Promise<T>,
  opts: { max?: number; sleep?: (ms: number) => Promise<void>; rand?: () => number } = {},
): Promise<T> {
  const { max = 5, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), rand } = opts;
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn(attempt);
    } catch (err) {
      const retryable = err instanceof RateLimitedError || (err as { retryable?: boolean })?.retryable;
      if (!retryable || attempt + 1 >= max) throw err;
      await sleep(backoffMs(attempt, { retryAfterMs: err instanceof RateLimitedError ? err.retryAfterMs : 0, rand }));
    }
  }
}
