import crypto from "node:crypto";

/** Signature scheme: HMAC-SHA256 over `${timestamp}.${rawBody}`, sent as `v1=<hex>` with the timestamp. */
export function signWebhook(secret: string, timestamp: number, body: string): string {
  return "v1=" + crypto.createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex");
}

/** Reference verifier for receivers (also used in tests). Rejects stale timestamps to stop replays. */
export function verifyWebhook(secret: string, timestamp: number, body: string, signature: string, toleranceSec = 300, nowSec = Math.floor(Date.now() / 1000)): boolean {
  if (!Number.isFinite(timestamp) || Math.abs(nowSec - timestamp) > toleranceSec) return false;
  const expected = Buffer.from(signWebhook(secret, timestamp, body));
  const got = Buffer.from(signature);
  return got.length === expected.length && crypto.timingSafeEqual(got, expected);
}

export const newWebhookSecret = () => "whsec_" + crypto.randomBytes(24).toString("base64url");

export const EVENT_TYPES = ["run.created", "run.completed", "approval.requested", "approval.decided", "test.ping"] as const;
export type EventType = (typeof EVENT_TYPES)[number];

/** Retry schedule in seconds after attempt N fails (attempt 1 is immediate). */
const BACKOFF = [30, 120, 600, 3600, 6 * 3600, 12 * 3600, 24 * 3600];
export const MAX_ATTEMPTS = BACKOFF.length + 1;
/** Seconds until the next attempt after `attempts` failures, or null when retries are exhausted. */
export const nextDelaySeconds = (attempts: number): number | null => (attempts >= MAX_ATTEMPTS ? null : BACKOFF[attempts - 1] ?? null);

export const matchesEvent = (subscribed: string[], type: string) => subscribed.includes("*") || subscribed.includes(type);
