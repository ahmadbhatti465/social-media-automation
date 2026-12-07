import assert from "node:assert/strict";
import test from "node:test";

import { checkApiKey, checkWebhook } from "../lib/api-auth";

const KEY = "test_studio_key_123";

function env(name: string, value: string | undefined): void {
  if (value === undefined) {
    delete process.env[name];
  } else {
    (process.env as Record<string, string>)[name] = value;
  }
}

function withKey(value?: string): Request {
  const headers: Record<string, string> = {};
  if (value !== undefined) headers["x-api-key"] = value;
  return new Request("http://localhost/api/v1/health", { headers });
}

// ── checkApiKey production fail-closed ──────────────────────────────────────

test("checkApiKey returns 503 in production when key is unset", () => {
  env("STUDIO_API_KEY", "");
  env("NODE_ENV", "production");
  const res = checkApiKey(withKey());
  assert.ok(res);
  assert.equal(res.status, 503);
  assert.equal((res as Response).status, 503);
});

// reset after
test("checkApiKey still rejects missing key in dev", () => {
  env("STUDIO_API_KEY", KEY);
  env("NODE_ENV", "development");
  const res = checkApiKey(withKey());
  assert.ok(res);
  assert.equal(res.status, 401);
});

test("checkApiKey accepts correct key in production", () => {
  env("STUDIO_API_KEY", KEY);
  env("NODE_ENV", "production");
  assert.equal(checkApiKey(withKey(KEY)), null);
});

// ── checkWebhook production fail-closed ─────────────────────────────────────

test("checkWebhook returns 503 in production when webhook secret unset", () => {
  env("VAPI_WEBHOOK_SECRET", "");
  env("NODE_ENV", "production");
  const res = checkWebhook(withKey(KEY), "VAPI_WEBHOOK_SECRET");
  assert.ok(res);
  assert.equal(res.status, 503);
});

test("checkWebhook falls back to API key in dev when secret unset", () => {
  env("VAPI_WEBHOOK_SECRET", "");
  env("NODE_ENV", "development");
  // correct API key -> passes
  assert.equal(checkWebhook(withKey(KEY), "VAPI_WEBHOOK_SECRET"), null);
  // missing API key -> 401 via fallback
  const res = checkWebhook(withKey(), "VAPI_WEBHOOK_SECRET");
  assert.ok(res);
  assert.equal(res.status, 401);
});

test("checkWebhook accepts matching secret header in production", () => {
  env("VAPI_WEBHOOK_SECRET", "wh_secret_123");
  env("NODE_ENV", "production");
  const req = new Request("http://localhost/api/v1/calls/webhook", {
    headers: { "x-webhook-secret": "wh_secret_123" },
  });
  assert.equal(checkWebhook(req, "VAPI_WEBHOOK_SECRET"), null);
});

test("checkWebhook rejects wrong secret in production", () => {
  env("VAPI_WEBHOOK_SECRET", "wh_secret_123");
  env("NODE_ENV", "production");
  const req = new Request("http://localhost/api/v1/calls/webhook", {
    headers: { "x-webhook-secret": "wrong" },
  });
  const res = checkWebhook(req, "VAPI_WEBHOOK_SECRET");
  assert.ok(res);
  assert.equal(res.status, 401);
});

// clean up env
test("teardown env", () => {
  env("NODE_ENV", undefined);
  env("STUDIO_API_KEY", undefined);
  env("VAPI_WEBHOOK_SECRET", undefined);
});
