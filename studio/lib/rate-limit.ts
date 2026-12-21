/**
 * Fixed-window rate limiter for authentication endpoints.
 *
 * Uses Redis when REDIS_URL is set (shared across Studio replicas), falling
 * back to an in-process Map for single-container deployments. The in-memory
 * map is shared across dev hot reloads via globalThis.
 */

import { Redis } from "ioredis";

interface Bucket {
  count: number;
  resetAt: number;
}

declare global {
  // eslint-disable-next-line no-var
  var __reaRateBuckets: Map<string, Bucket> | undefined;
  // eslint-disable-next-line no-var
  var __reaRateRedis: Redis | null | undefined;
}

const buckets = global.__reaRateBuckets ?? new Map<string, Bucket>();
if (process.env.NODE_ENV !== "production") global.__reaRateBuckets = buckets;

// Keep the map from growing without bound if an attacker rotates identifiers.
const MAX_BUCKETS = 10_000;

let redisClient: Redis | null | undefined = global.__reaRateRedis;

export function getRedis(): Redis | null {
  if (redisClient !== undefined) return redisClient;
  const url = process.env.REDIS_URL;
  if (!url) {
    redisClient = null;
    global.__reaRateRedis = null;
    return null;
  }
  try {
    redisClient = new Redis(url);
    global.__reaRateRedis = redisClient;
    return redisClient;
  } catch {
    redisClient = null;
    global.__reaRateRedis = null;
    return null;
  }
}

export interface RateLimitResult {
  ok: boolean;
  retryAfterSeconds: number;
}

/** Redis key prefix for rate-limit counters. */
const REDIS_PREFIX = "rl:";

async function redisRateLimit(
  key: string,
  limit: number,
  windowMs: number,
): Promise<RateLimitResult | null> {
  const redis = getRedis();
  if (!redis) return null;

  const rlKey = `${REDIS_PREFIX}${key}`;
  const count = await redis.incr(rlKey);
  if (count === 1) {
    await redis.expire(rlKey, Math.ceil(windowMs / 1000));
  }
  if (count > limit) {
    const ttl = await redis.ttl(rlKey);
    return {
      ok: false,
      retryAfterSeconds: Math.max(1, ttl > 0 ? ttl : Math.ceil(windowMs / 1000)),
    };
  }
  return { ok: true, retryAfterSeconds: 0 };
}

async function redisResetRateLimit(key: string): Promise<void> {
  const redis = getRedis();
  if (!redis) return;
  await redis.del(`${REDIS_PREFIX}${key}`);
}

export async function rateLimit(
  key: string,
  limit: number,
  windowMs: number,
): Promise<RateLimitResult> {
  // Try Redis first (shared across replicas).
  const redisResult = await redisRateLimit(key, limit, windowMs);
  if (redisResult !== null) return redisResult;

  // Fall back to in-memory map (single container).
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

export async function resetRateLimit(key: string): Promise<void> {
  buckets.delete(key);
  // Fire-and-forget Redis reset; local map is the source of truth when Redis
  // is unavailable.
  void redisResetRateLimit(key);
}
