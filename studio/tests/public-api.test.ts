import assert from "node:assert/strict";
import test from "node:test";

import { openApiSpec } from "../lib/public/openapi";
import { decodeCursor, encodeCursor, pageLimit, paginate } from "../lib/public/pagination";
import { MAX_ATTEMPTS, matchesEvent, nextDelaySeconds, signWebhook, verifyWebhook } from "../lib/webhooks/sign";

test("webhook signature verifies, and rejects tampering, wrong secret and replays", () => {
  const body = '{"id":"1","type":"run.completed"}';
  const ts = 1_800_000_000;
  const sig = signWebhook("whsec_a", ts, body);
  assert.ok(verifyWebhook("whsec_a", ts, body, sig, 300, ts + 5));
  assert.ok(!verifyWebhook("whsec_a", ts, body + " ", sig, 300, ts + 5));
  assert.ok(!verifyWebhook("whsec_b", ts, body, sig, 300, ts + 5));
  assert.ok(!verifyWebhook("whsec_a", ts + 1, body, sig, 300, ts + 5), "timestamp is covered by the signature");
  assert.ok(!verifyWebhook("whsec_a", ts, body, sig, 300, ts + 3600), "stale = replay");
  assert.ok(!verifyWebhook("whsec_a", ts, body, "v1=00", 300, ts));
});

test("retry schedule is bounded and increasing", () => {
  assert.equal(nextDelaySeconds(1), 30);
  assert.ok((nextDelaySeconds(4) ?? 0) > (nextDelaySeconds(2) ?? 0));
  assert.equal(nextDelaySeconds(MAX_ATTEMPTS), null, "gives up after the last attempt");
  assert.ok(MAX_ATTEMPTS >= 6);
});

test("event matching: wildcard and exact", () => {
  assert.ok(matchesEvent(["*"], "run.completed"));
  assert.ok(matchesEvent(["run.completed"], "run.completed"));
  assert.ok(!matchesEvent(["approval.requested"], "run.completed"));
});

test("cursor round-trips; garbage is rejected", () => {
  const c = { t: "2026-12-23T10:00:00.000Z", id: "11111111-1111-1111-1111-111111111111" };
  assert.deepEqual(decodeCursor(encodeCursor(c)), c);
  assert.equal(decodeCursor(null), null);
  assert.throws(() => decodeCursor("not-a-cursor"), /invalid cursor/);
  assert.throws(() => decodeCursor(Buffer.from(JSON.stringify({ t: "x", id: "y" })).toString("base64url")), /invalid cursor/);
});

test("pagination trims the probe row and emits a cursor only when more exist", () => {
  const rows = Array.from({ length: 4 }, (_, i) => ({ id: `0000000${i}-0000-0000-0000-000000000000`, created_at: new Date(2026, 0, 10 - i) }));
  const p = paginate(rows, 3);
  assert.equal(p.data.length, 3);
  assert.deepEqual(decodeCursor(p.next_cursor!)?.id, rows[2].id);
  assert.equal(paginate(rows.slice(0, 3), 3).next_cursor, null);
  assert.equal(pageLimit("500"), 100);
  assert.equal(pageLimit("0"), 25);
  assert.equal(pageLimit("abc"), 25);
  assert.equal(pageLimit(null), 25);
});

test("OpenAPI document is well-formed and every $ref resolves", () => {
  const spec = openApiSpec("https://x.test");
  assert.equal(spec.openapi, "3.1.0");
  const refs = [...JSON.stringify(spec).matchAll(/"\$ref":"#\/components\/schemas\/(\w+)"/g)].map((m) => m[1]);
  assert.ok(refs.length > 5);
  for (const r of refs) assert.ok((spec.components.schemas as Record<string, unknown>)[r], `dangling $ref ${r}`);
  for (const p of ["/agents", "/agents/{id}/runs", "/runs", "/runs/{id}", "/runs/{id}/cancel", "/approvals", "/approvals/{id}/decision", "/usage"]) assert.ok(p in spec.paths, p);
});
