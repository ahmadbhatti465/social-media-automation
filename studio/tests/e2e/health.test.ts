import assert from "node:assert/strict";
import test from "node:test";

import { GET } from "../../app/api/v1/health/route";

test("health endpoint returns a shaped response (503 when DB unavailable)", async () => {
  const res = await GET(new Request("http://localhost/api/v1/health"));
  const body = await res.json();

  // Without a test database, the DB query fails and health returns 503.
  // Either way the response must carry the expected shape.
  assert.ok(["ok", "service", "mode", "storage", "latency_ms", "at"].every(
    (k) => k in body,
  ));
  assert.equal(body.service, "rea-studio");
  assert.ok(typeof body.latency_ms === "number");
  assert.ok(["mock", "live"].includes(body.mode));
  assert.ok(["local", "s3"].includes(body.storage));
  assert.ok(res.status === 200 || res.status === 503);
});
