import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";

import { callMinutes, smsSegments } from "../lib/billing/comms";
import { llmCostUsd } from "../lib/llm";

test("LLM cost uses the price of the model that ran", () => {
  delete process.env.LLM_PRICE_IN_PER_MTOK; delete process.env.LLM_PRICE_OUT_PER_MTOK;
  const M = 1e6;
  assert.equal(llmCostUsd("claude-sonnet-5-6", M, M), 12);
  assert.equal(llmCostUsd("claude-opus-5-6", M, M), 24);
  assert.equal(llmCostUsd("claude-opus-5", M, M), 30, "not mistaken for 5.5 or 5.6");
  assert.equal(llmCostUsd("claude-sonnet-4-6", M, M), 18);
  assert.equal(llmCostUsd("claude-haiku-4-5-20251001", M, M), 6, "dated ids match");
  assert.ok(Math.abs(llmCostUsd("claude-haiku-5-5", 100_000, 0) - 0.01) < 1e-9);
  assert.ok(Math.abs(llmCostUsd("claude-haiku-5-5", 100_001, 0) - 0.0500005) < 1e-9, "long prompts cost more");
  assert.equal(llmCostUsd("some-new-model", M, M), 60, "an unknown model is assumed dear, not free");
  process.env.LLM_PRICE_IN_PER_MTOK = ""; // what docker compose passes when unset
  assert.equal(llmCostUsd("claude-sonnet-5-6", M, 0), 2);
  process.env.LLM_PRICE_IN_PER_MTOK = "7";
  assert.equal(llmCostUsd("claude-sonnet-5-6", M, 0), 7);
  delete process.env.LLM_PRICE_IN_PER_MTOK;
});

test("texts are counted in the segments a carrier bills", () => {
  assert.equal(smsSegments(""), 0);
  assert.equal(smsSegments("a".repeat(160)), 1);
  assert.equal(smsSegments("a".repeat(161)), 2);
  assert.equal(smsSegments("a".repeat(307)), 3);
  assert.equal(smsSegments("€".repeat(80)), 1);
  assert.equal(smsSegments("€".repeat(81)), 2);
  assert.equal(smsSegments("م".repeat(70)), 1);
  assert.equal(smsSegments("م".repeat(71)), 2);
  assert.equal(smsSegments("a".repeat(100) + "😀"), 2);
});

test("calls are counted in started minutes", () => {
  assert.deepEqual([0, 1, 60, 61, 240].map(callMinutes), [0, 1, 1, 2, 4]);
});

// Settings are read once per process, so each case gets its own.
const run = (code: string, env: Record<string, string>) => {
  const r = spawnSync(process.execPath, ["--import", "tsx", "-e", code], { encoding: "utf8", env: { PATH: process.env.PATH ?? "", SystemRoot: process.env.SystemRoot ?? "", TEMP: process.env.TEMP ?? "", TMP: process.env.TMP ?? "", ...env } as never });
  return r.stdout + r.stderr;
};
const LIVE = {
  NODE_ENV: "production", MOCK_MODE: "false", APP_URL: "https://x.test", DATABASE_URL: "postgres://x", AUTH_SECRET: "s", STUDIO_API_KEY: "k", TOKEN_ENC_KEY: "t",
  OPENAI_API_KEY: "o", RESEND_API_KEY: "r", ANTHROPIC_API_KEY: "a",
};
const VALIDATE = `import("./lib/env").then((m) => { m = m.default ?? m; try { m.validateEnv(); console.log("VALID"); } catch (e) { console.log(e.message); } })`;

test("startup: Claude is required, optional features only when partly filled in", () => {
  assert.match(run(VALIDATE, LIVE), /VALID/);
  assert.match(run(VALIDATE, { ...LIVE, ANTHROPIC_API_KEY: "" }), /ANTHROPIC_API_KEY is not configured/);
  const half = run(VALIDATE, { ...LIVE, VAPI_API_KEY: "v", TWILIO_ACCOUNT_SID: "AC1", POSTIZ_API_URL: "https://p.test" });
  assert.match(half, /VAPI_WEBHOOK_SECRET is not configured \(calls/);
  assert.match(half, /TWILIO_AUTH_TOKEN is not configured \(text messages/);
  assert.doesNotMatch(half, /POSTIZ/, "a base URL alone does not turn Postiz on");
});

test("production never pretends to send a text, call or post", () => {
  const code = `Promise.all([import("./lib/twilio"), import("./lib/postiz"), import("./lib/vapi")]).then(async (all) => {
    const [t, p, v] = all.map((m) => m.default ?? m);
    const tries = [t.sendSms("+15125550100", "hi"), p.createPost([], new Date()), v.startCall({ phone: "+15125550100" }, {})];
    for (const r of await Promise.allSettled(tries)) console.log(r.status, r.reason?.message);
  })`;
  const live = run(code, LIVE);
  assert.equal(live.match(/rejected .*not set up on this server/g)?.length, 3, live);
  assert.equal(run(code, { ...LIVE, NODE_ENV: "development" }).match(/^fulfilled/gm)?.length, 3, "development still simulates");
});
