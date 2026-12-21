import assert from "node:assert/strict";
import test from "node:test";

import { effectivePolicy, decide } from "../lib/runtime/policy";
import { assertSafeUrl, fillPath, isPrivateIp, readCapped, validateInput } from "../lib/runtime/safe-http";
import { AgentInput } from "../lib/runtime/agents";

test("isPrivateIp covers loopback, RFC1918, link-local, CGNAT, v6 and mapped v4", () => {
  for (const ip of ["127.0.0.1", "10.1.2.3", "172.16.0.1", "172.31.255.255", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "::1", "fd00::1", "fe80::1", "::ffff:10.0.0.1"]) {
    assert.ok(isPrivateIp(ip), ip);
  }
  for (const ip of ["8.8.8.8", "1.1.1.1", "172.32.0.1", "2606:4700:4700::1111"]) assert.ok(!isPrivateIp(ip), ip);
});

test("assertSafeUrl: https only, allowlisted host, no creds, no private literals", () => {
  const ok = assertSafeUrl("https://api.example.com/v1/x", ["example.com"]);
  assert.equal(ok.hostname, "api.example.com");
  assert.throws(() => assertSafeUrl("http://api.example.com/", ["example.com"]), /https/);
  assert.throws(() => assertSafeUrl("https://evil.com/", ["example.com"]), /allowed hosts/);
  assert.throws(() => assertSafeUrl("https://notexample.com/", ["example.com"]), /allowed hosts/, "suffix must be a label boundary");
  assert.throws(() => assertSafeUrl("https://user:pw@api.example.com/", ["example.com"]), /credentials/);
  assert.throws(() => assertSafeUrl("https://169.254.169.254/latest", ["169.254.169.254"]), /private/);
  assert.throws(() => assertSafeUrl("https://localhost/", ["localhost"]), /internal/);
  assert.throws(() => assertSafeUrl("not a url", ["x.com"]), /invalid/);
});

test("fillPath encodes params, strips them from the body, rejects traversal", () => {
  const r = fillPath("/items/{id}/notes", { id: "a b", q: "x" });
  assert.equal(r.path, "/items/a%20b/notes");
  assert.deepEqual(r.rest, { q: "x" });
  assert.throws(() => fillPath("/items/{id}", { id: ".." }), /invalid path/);
  assert.throws(() => fillPath("/items/{id}", { id: "a/b" }), /invalid path/);
  assert.throws(() => fillPath("/items/{id}", {}), /missing path/);
  assert.throws(() => fillPath("items", {}), /start with/);
});

test("validateInput: required, types, enum, extra properties, nested arrays", () => {
  const schema = { type: "object", additionalProperties: false, required: ["to"], properties: {
    to: { type: "array", items: { type: "string" } }, n: { type: "integer", minimum: 1, maximum: 5 }, mode: { type: "string", enum: ["a", "b"] } } };
  assert.deepEqual(validateInput(schema, { to: ["x"], n: 2, mode: "a" }), []);
  assert.ok(validateInput(schema, {}).some((e) => /to is required/.test(e)));
  assert.ok(validateInput(schema, { to: [1] }).length);
  assert.ok(validateInput(schema, { to: [], n: 9 }).length);
  assert.ok(validateInput(schema, { to: [], mode: "z" }).length);
  assert.ok(validateInput(schema, { to: [], extra: 1 }).some((e) => /not allowed/.test(e)));
  assert.ok(validateInput(schema, "str").length);
});

test("readCapped never buffers more than the cap", async () => {
  const big = new Response("x".repeat(10_000));
  const { text, truncated } = await readCapped(big, 100);
  assert.equal(text.length, 100);
  assert.ok(truncated);
  const small = await readCapped(new Response("hi"), 100);
  assert.deepEqual(small, { text: "hi", truncated: false });
});

test("autonomy can only narrow workspace policy", () => {
  const open = { autopilot_mode: true, medium_auto: true };
  const closed = { autopilot_mode: false, medium_auto: false };
  assert.deepEqual(effectivePolicy("manual", open), { autopilot: false, mediumAuto: false });
  assert.deepEqual(effectivePolicy("assisted", open), { autopilot: false, mediumAuto: true });
  assert.deepEqual(effectivePolicy("auto", open), { autopilot: true, mediumAuto: true });
  assert.deepEqual(effectivePolicy("auto", closed), { autopilot: false, mediumAuto: false }, "workspace says no");
  assert.equal(decide("HIGH", effectivePolicy("assisted", open)), "needs_approval");
  assert.equal(decide("HIGH", effectivePolicy("auto", open)), "allow");
  assert.equal(decide("LOW", effectivePolicy("manual", closed)), "allow");
  assert.equal(decide("MEDIUM", effectivePolicy("manual", open)), "needs_approval");
});

test("agent input validation bounds limits and tool names", () => {
  assert.ok(AgentInput.safeParse({ name: "ok agent" }).success);
  assert.ok(!AgentInput.safeParse({ name: "x" }).success);
  assert.ok(!AgentInput.safeParse({ name: "ok agent", max_steps: 9999 }).success);
  assert.ok(!AgentInput.safeParse({ name: "ok agent", tool_allowlist: ["Bad Name"] }).success);
});
