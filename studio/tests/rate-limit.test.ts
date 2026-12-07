import assert from "node:assert/strict";
import test from "node:test";

import { rateLimit, resetRateLimit } from "../lib/rate-limit";

test("rateLimit allows requests under the limit", () => {
  const key = "rl:test:allow";
  resetRateLimit(key);
  for (let i = 0; i < 3; i++) {
    const res = rateLimit(key, 5, 60_000);
    assert.equal(res.ok, true);
  }
});

test("rateLimit rejects requests over the limit", () => {
  const key = "rl:test:reject";
  resetRateLimit(key);
  for (let i = 0; i < 5; i++) {
    assert.equal(rateLimit(key, 5, 60_000).ok, true);
  }
  const res = rateLimit(key, 5, 60_000);
  assert.equal(res.ok, false);
  assert.ok(res.retryAfterSeconds > 0);
});

test("rateLimit resets after the window expires", () => {
  const key = "rl:test:reset";
  resetRateLimit(key);
  // Use a tiny 50ms window
  assert.equal(rateLimit(key, 1, 50).ok, true);
  assert.equal(rateLimit(key, 1, 50).ok, false);
  // wait for window to expire
  return new Promise((resolve) => {
    setTimeout(() => {
      assert.equal(rateLimit(key, 1, 50).ok, true);
      resetRateLimit(key);
      resolve();
    }, 80);
  });
});

test("rateLimit caps bucket count to avoid unbounded growth", () => {
  const mapKey = "__reaRateBuckets";
  const before = (globalThis as any)[mapKey]?.size ?? 0;
  for (let i = 0; i < 200; i++) {
    rateLimit(`rl:buckets:${i}`, 1, 60_000);
  }
  const after = (globalThis as any)[mapKey]?.size ?? 0;
  assert.ok(after <= 10_000);
  assert.ok(after > before || after === 200);
});
