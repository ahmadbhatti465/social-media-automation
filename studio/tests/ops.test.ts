import assert from "node:assert/strict";
import test from "node:test";

import { NextRequest } from "next/server";

import { Checks, failedChecks, hasAnyCheck } from "../lib/evals/checks";
import { fingerprint, scrub } from "../lib/ops/scrub";
import { onboardingFrom } from "../lib/onboarding";
import { levelAllows } from "../lib/platform/admin";
import { SUPPORT_COOKIE } from "../lib/platform/support";
import { middleware } from "../middleware";

test("scrub removes credentials and personal data but keeps the useful part", () => {
  const cases: [string, RegExp][] = [
    ["connect postgres://app:hunter22@db:5432/x failed", /hunter22/],
    ["redis://:s3cretpw@redis:6379 refused", /s3cretpw/],
    ["Authorization: Bearer abcdef1234567890", /abcdef1234567890/],
    ["key gk_abc12345_zzzzzzzzzzzz rejected", /zzzzzzzz/],
    ["bad sk-ant-REDACTED", /AAAABBBB/],
    ['{"password":"letmein99"}', /letmein99/],
    ["GET /cb?code=4/0AbCdEf&state=1", /0AbCdEf/],
    ["no such user jane@example.com", /jane@example/],
  ];
  for (const [input, secret] of cases) assert.doesNotMatch(scrub(input), secret, input);
  assert.match(scrub("connect postgres://app:hunter22@db:5432/x failed"), /connect postgres:\/\/.*@db.* failed/);
  assert.equal(scrub("relation \"foo\" does not exist"), "relation \"foo\" does not exist");
});

test("the same bug with different ids is one group; different bugs are not", () => {
  const f = (m: string, where = "agent-runs") => fingerprint("worker", where, "Error", m);
  assert.equal(f("run 7d9f0a52-1111-4222-8333-444455556666 failed after 12 tries"), f("run 0a9f0a52-9999-4222-8333-444455550000 failed after 3 tries"));
  assert.notEqual(f("run failed"), f("post failed"));
  assert.notEqual(f("run failed"), f("run failed", "publish"));
});

test("evaluation checks report each failure and pass when all hold", () => {
  const c = Checks.parse({ contains: ["Paris"], not_contains: ["sorry"], tools_called: ["current_time"], tools_not_called: ["send_email"], max_chars: 20, max_steps: 3 });
  assert.deepEqual(failedChecks(c, { answer: "It is paris.", tools: ["current_time"], steps: 3, costUsd: 0 }), []);
  assert.equal(failedChecks(c, { answer: "Sorry, I really cannot say", tools: ["send_email"], steps: 4, costUsd: 0 }).length, 6);
  assert.equal(hasAnyCheck(Checks.parse({})), false);
  assert.equal(Checks.safeParse({ contians: ["typo"] }).success, false, "unknown checks are refused, not ignored");
});

test("onboarding is complete when the required steps are, whatever the optional ones say", () => {
  const f = { named: true, voice: true, connected: false, campaign: false, guarded: false, teammates: false, paid: false, dismissed: false };
  assert.equal(onboardingFrom(f).complete, false);
  assert.equal(onboardingFrom(f).remaining, 1);
  assert.equal(onboardingFrom({ ...f, campaign: true }).complete, true, "a social account is not needed: a platform can take days to approve one");
});

test("operator levels", () => {
  assert.ok(levelAllows("admin", "support") && levelAllows("admin", "admin") && levelAllows("support", "support"));
  assert.ok(!levelAllows("support", "admin") && !levelAllows(null, "support"));
});

test("a support session blocks every write, on every path, except leaving", () => {
  const call = (method: string, path: string, cookie = true) =>
    middleware(new NextRequest(`http://localhost${path}`, { method, headers: cookie ? { cookie: `${SUPPORT_COOKIE}=x` } : {} })).status;
  for (const m of ["POST", "PUT", "PATCH", "DELETE"]) for (const p of ["/agents", "/admin/queues", "/api/media/upload", "/api/support/end/x"]) assert.equal(call(m, p), 403, `${m} ${p}`);
  assert.equal(call("GET", "/agents"), 200);
  assert.equal(call("POST", "/api/support/end"), 200);
  assert.equal(call("POST", "/agents", false), 200);
});
