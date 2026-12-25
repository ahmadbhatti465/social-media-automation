import test from "node:test";
import assert from "node:assert/strict";
import { canTransition, GOAL_STATUSES, assertTransition, InvalidTransitionError } from "../lib/goals/state";
import { gate } from "../lib/agents/risk";
import { encryptSecret, decryptSecret } from "../lib/crypto";
import { backoffMs, idempotencyKey, withRetry, RateLimitedError } from "../lib/agents/retry";

const who = { country: "US", industry: "general" };

test("terminal states have no exits; FAILED reachable from active states", () => {
  for (const s of GOAL_STATUSES) {
    if (s === "COMPLETED" || s === "FAILED") assert.equal(canTransition(s, "QUEUED"), false);
    else assert.equal(canTransition(s, "FAILED"), true);
  }
  assert.throws(() => assertTransition("QUEUED", "PUBLISHING"), InvalidTransitionError);
  assert.equal(canTransition("AWAITING_APPROVAL", "SCHEDULED"), true);
});

test("HIGH risk never auto-runs without autopilot or approval", () => {
  const off = { autopilot: false, mediumAuto: true };
  assert.equal(gate("HIGH", off), "needs_approval");
  assert.equal(gate("HIGH", off, true), "allow");
  assert.equal(gate("HIGH", { autopilot: true, mediumAuto: false }), "allow");
  assert.equal(gate("LOW", off), "allow");
  assert.equal(gate("MEDIUM", { autopilot: false, mediumAuto: false }), "needs_approval");
});

test("crypto round-trips and rejects tampering", () => {
  const enc = encryptSecret("oauth-token");
  assert.notEqual(enc, "oauth-token");
  assert.equal(decryptSecret(enc), "oauth-token");
  const bad = enc.slice(0, -2) + (enc.endsWith("AA") ? "BB" : "AA");
  assert.throws(() => decryptSecret(bad));
});

test("idempotency key is stable and input-sensitive", () => {
  const a = idempotencyKey("g", "p", "x", "2026-01-01T00:00:00Z");
  assert.equal(a, idempotencyKey("g", "p", "x", "2026-01-01T00:00:00Z"));
  assert.notEqual(a, idempotencyKey("g", "p", "linkedin", "2026-01-01T00:00:00Z"));
});

test("backoff grows, is capped, and honors Retry-After", () => {
  const max = () => 0.999999;
  assert.ok(backoffMs(3, { rand: max }) > backoffMs(1, { rand: max }));
  assert.ok(backoffMs(30, { rand: max, maxMs: 10_000 }) <= 10_000);
  assert.equal(backoffMs(0, { rand: () => 0, retryAfterMs: 7000 }), 7000);
});

test("withRetry retries rate limits then succeeds; non-retryable throws immediately", async () => {
  let n = 0;
  const sleeps: number[] = [];
  const out = await withRetry(async () => { if (++n < 3) throw new RateLimitedError(); return "ok"; },
    { sleep: async (ms) => { sleeps.push(ms); }, rand: () => 0.5 });
  assert.equal(out, "ok");
  assert.equal(sleeps.length, 2);
  let m = 0;
  await assert.rejects(withRetry(async () => { m++; throw new Error("fatal"); }, { sleep: async () => {} }));
  assert.equal(m, 1);
});

import { deterministicCheck } from "../lib/agents/critic";
import { extractJson } from "../lib/llm";

test("critic flags banned words, over-limit and empty posts", () => {
  assert.deepEqual(deterministicCheck({ platform: "x", text: "ok post", bannedWords: ["cheap"], who }), []);
  assert.match(deterministicCheck({ platform: "x", text: "So CHEAP!", bannedWords: ["cheap"], who })[0], /banned/);
  assert.match(deterministicCheck({ platform: "x", text: "a".repeat(281), bannedWords: [], who })[0], /limit/);
  assert.equal(deterministicCheck({ platform: "x", text: "cheapest", bannedWords: ["cheap"], who }).length, 0); // whole-word
  assert.ok(deterministicCheck({ platform: "x", text: "  ", bannedWords: [], who }).length);
});

test("extractJson handles prose, braces in strings and rejects garbage", () => {
  assert.deepEqual(extractJson('here: {"a":"x}y","b":{"c":1}} done'), { a: "x}y", b: { c: 1 } });
  assert.throws(() => extractJson("no json"));
});
