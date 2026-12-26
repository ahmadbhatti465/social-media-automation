import { getRedis } from "../rate-limit";
import { RateLimitedError } from "../agents/retry";

export interface BucketSpec {
  capacity: number;
  /** Tokens added per second. */
  refillPerSec: number;
}

/** Conservative per-connection defaults; override with PLATFORM_LIMITS_JSON='{"x":{"capacity":3,"refillPerSec":0.02}}'. */
const DEFAULTS: Record<string, BucketSpec> = {
  linkedin: { capacity: 10, refillPerSec: 0.2 },
  x: { capacity: 5, refillPerSec: 0.05 },
  instagram: { capacity: 8, refillPerSec: 0.1 },
  meta: { capacity: 10, refillPerSec: 0.5 },
  // Postiz allows 30 requests an hour: a burst of 10, then 20 an hour.
  postiz: { capacity: 10, refillPerSec: 20 / 3600 },
  // Reading numbers may use part of it, never the share that posts need.
  "postiz-read": { capacity: 3, refillPerSec: 9 / 3600 },
};

export function specFor(platform: string): BucketSpec {
  try {
    const o = JSON.parse(process.env.PLATFORM_LIMITS_JSON || "{}");
    if (o[platform]?.capacity > 0 && o[platform]?.refillPerSec > 0) return o[platform];
  } catch { /* ignore bad override */ }
  return DEFAULTS[platform] ?? { capacity: 5, refillPerSec: 0.1 };
}

export interface BucketState {
  tokens: number;
  ts: number;
  blockUntil: number;
}

/** Pure token-bucket step. Returns ms to wait (0 = a token was taken) and the next state. */
export function step(s: BucketState | undefined, spec: BucketSpec, now: number): { wait: number; next: BucketState } {
  const cur = s ?? { tokens: spec.capacity, ts: now, blockUntil: 0 };
  const tokens = Math.min(spec.capacity, cur.tokens + ((now - cur.ts) / 1000) * spec.refillPerSec);
  if (cur.blockUntil > now) return { wait: cur.blockUntil - now, next: { tokens, ts: now, blockUntil: cur.blockUntil } };
  if (tokens >= 1) return { wait: 0, next: { tokens: tokens - 1, ts: now, blockUntil: 0 } };
  return { wait: Math.ceil(((1 - tokens) / spec.refillPerSec) * 1000), next: { tokens, ts: now, blockUntil: 0 } };
}

const LUA = `
local k=KEYS[1]; local cap=tonumber(ARGV[1]); local rate=tonumber(ARGV[2]); local now=tonumber(ARGV[3])
local d=redis.call('HMGET',k,'t','ts','b')
local tokens=tonumber(d[1]); if tokens==nil then tokens=cap end
local ts=tonumber(d[2]); if ts==nil then ts=now end
local block=tonumber(d[3]); if block==nil then block=0 end
tokens=math.min(cap, tokens+((now-ts)/1000)*rate)
local wait=0
if block>now then wait=block-now
elseif tokens>=1 then tokens=tokens-1; block=0
else wait=math.ceil(((1-tokens)/rate)*1000) end
redis.call('HSET',k,'t',tokens,'ts',now,'b',block)
redis.call('PEXPIRE',k,3600000)
return wait`;

const mem = new Map<string, BucketState>();
const PREFIX = "pb:";

async function take(key: string, spec: BucketSpec, now: number): Promise<number> {
  const redis = getRedis();
  if (redis) {
    return Number(await redis.eval(LUA, 1, PREFIX + key, spec.capacity, spec.refillPerSec, now));
  }
  const { wait, next } = step(mem.get(key), spec, now);
  if (mem.size > 5000) mem.clear();
  mem.set(key, next);
  return wait;
}

/**
 * Waits for a token. Short waits are slept through; a wait longer than `maxWaitMs`
 * (e.g. after a 429 told us to back off for minutes) throws RateLimitedError so the
 * queue's own backoff takes over instead of tying up a worker slot.
 */
export async function acquire(
  key: string,
  spec: BucketSpec,
  opts: { maxWaitMs?: number; now?: () => number; sleep?: (ms: number) => Promise<void> } = {},
): Promise<void> {
  const { maxWaitMs = 30_000, now = Date.now, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = opts;
  const deadline = now() + maxWaitMs;
  for (;;) {
    const wait = await take(key, spec, now());
    if (wait <= 0) return;
    if (now() + wait > deadline) throw new RateLimitedError(wait);
    await sleep(wait);
  }
}

/** Called when the platform returns 429: block this key for `ms` across all workers. */
export async function penalize(key: string, ms: number, now = Date.now()): Promise<void> {
  const until = now + ms;
  const redis = getRedis();
  if (redis) {
    await redis.eval(
      `local b=tonumber(redis.call('HGET',KEYS[1],'b')) or 0; if tonumber(ARGV[1])>b then redis.call('HSET',KEYS[1],'b',ARGV[1]) end; redis.call('PEXPIRE',KEYS[1],3600000); return 1`,
      1, PREFIX + key, until,
    );
    return;
  }
  const s = mem.get(key) ?? { tokens: 0, ts: now, blockUntil: 0 };
  mem.set(key, { ...s, blockUntil: Math.max(s.blockUntil, until) });
}

export function resetBuckets() {
  mem.clear();
}
