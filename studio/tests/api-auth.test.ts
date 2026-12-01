import assert from "node:assert/strict";
import test from "node:test";

import { checkApiKey, fail, json, readJson } from "../lib/api-auth";

const KEY = "test_studio_key_123";

function withKey(value?: string): Request {
  const headers: Record<string, string> = {};
  if (value !== undefined) headers["x-api-key"] = value;
  return new Request("http://localhost/api/v1/health", { headers });
}

test("missing key is rejected with 401", async () => {
  process.env.STUDIO_API_KEY = KEY;
  const res = checkApiKey(withKey());
  assert.ok(res);
  assert.equal(res.status, 401);
  assert.equal((await res.json()).error, "missing api key");
});

test("wrong key is rejected", async () => {
  process.env.STUDIO_API_KEY = KEY;
  const res = checkApiKey(withKey("nope"));
  assert.ok(res);
  assert.equal(res.status, 401);
});

test("correct key passes", () => {
  process.env.STUDIO_API_KEY = KEY;
  assert.equal(checkApiKey(withKey(KEY)), null);
});

test("bearer token also works", () => {
  process.env.STUDIO_API_KEY = KEY;
  const req = new Request("http://localhost/x", {
    headers: { authorization: `Bearer ${KEY}` },
  });
  assert.equal(checkApiKey(req), null);
});

test("no configured key disables the check (local dev)", () => {
  process.env.STUDIO_API_KEY = "";
  assert.equal(checkApiKey(withKey()), null);
});

test("readJson tolerates empty and malformed bodies", async () => {
  const empty = new Request("http://localhost/x", { method: "POST", body: "{}" });
  assert.deepEqual(await readJson(empty), {});

  const bad = new Request("http://localhost/x", { method: "POST", body: "not json" });
  assert.deepEqual(await readJson(bad), {});
});

test("json and fail set status and shape", async () => {
  const ok = json({ a: 1 });
  assert.equal(ok.status, 200);
  assert.deepEqual(await ok.json(), { a: 1 });

  const err = fail("bad", 422);
  assert.equal(err.status, 422);
  assert.deepEqual(await err.json(), { error: "bad" });
});
