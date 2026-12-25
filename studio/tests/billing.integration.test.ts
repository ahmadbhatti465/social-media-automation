import assert from "node:assert/strict";
import test from "node:test";

// Real Postgres, connecting as the least-privilege `app` role:
//   GOAL_IT=1 DATABASE_URL=... npm test
process.env.MOCK_MODE = process.env.MOCK_MODE ?? "true";

test("billing: idempotent metering, overage split, hard cap, stripe webhook", { skip: process.env.GOAL_IT !== "1" }, async () => {
  const { tx, pool } = await import("../lib/db");
  const { signUp } = await import("../lib/auth");
  const { recordBillable } = await import("../lib/billing/meter");
  const { getBillingState, canRun } = await import("../lib/billing/entitlements");
  const { applyStripeEvent } = await import("../lib/billing/subscriptions");
  const { reportUsage } = await import("../lib/billing/report");
  const tag = Date.now().toString(36);

  const r = await signUp({ name: "Bill Payer", email: `bill-${tag}@x.test`, password: "Passw0rdBBB", confirm: "Passw0rdBBB", company: "Bill Co", profile: { country: "US", industry: "real-estate", timezone: "America/Chicago" } });
  assert.ok(r.ok);
  const C = (r as any).user.client_id as string;

  // free plan: 100 credits, hard cap. Task = 10 credits.
  assert.equal(await recordBillable({ clientId: C, kind: "task.goal_completed", quantity: 1, idempotencyKey: "task:goal:g1" }), true);
  assert.equal(await recordBillable({ clientId: C, kind: "task.goal_completed", quantity: 1, idempotencyKey: "task:goal:g1" }), false, "replay is a no-op");
  // concurrent duplicates still write once
  const dupes = await Promise.all(Array.from({ length: 5 }, () => recordBillable({ clientId: C, kind: "outcome.post_published", quantity: 1, idempotencyKey: "outcome:post:p1" })));
  assert.equal(dupes.filter(Boolean).length, 1);
  let s = await getBillingState(C);
  assert.equal(s.plan.code, "free");
  assert.equal(Math.round(s.usedCredits), 15);
  assert.equal(s.overageCredits, 0);
  assert.ok(s.access.canRun);

  // exhaust the hard cap
  await recordBillable({ clientId: C, kind: "outcome.lead", quantity: 4, idempotencyKey: "outcome:leads:g1" }); // +100
  const blocked = await canRun(C);
  assert.equal(blocked.canRun, false);
  assert.equal(blocked.code, "credits");

  // an exhausted tenant's goal pauses (not fails) and says why
  const { withTenant } = await import("../lib/tenant");
  const { advanceGoal } = await import("../lib/goals/orchestrator");
  const goalId = await withTenant(C, async (db) => (await db.query<{ id: string }>(
    `INSERT INTO campaign_goals (client_id, objective, audience, platforms, ends_at, voice_json, kpi_targets, autopilot, cost_cap_usd)
     VALUES ($1,'Get demo requests from founders','founders',ARRAY['linkedin'], now() + interval '7 days','{}','{}',false,25) RETURNING id`, [C])).rows[0].id);
  const next = await advanceGoal(C, goalId);
  assert.equal(next.kind, "monitor");
  const status = await withTenant(C, async (db) => ({
    g: (await db.query<{ status: string }>(`SELECT status FROM campaign_goals WHERE id=$1`, [goalId])).rows[0].status,
    m: (await db.query<{ message: string }>(`SELECT message FROM agent_steps WHERE goal_id=$1 ORDER BY seq DESC LIMIT 1`, [goalId])).rows[0].message,
  }));
  assert.equal(status.g, "QUEUED", "goal is not failed");
  assert.match(status.m, /^Paused: Included credits used/);
  await advanceGoal(C, goalId);
  const rows = await withTenant(C, async (db) => (await db.query(`SELECT 1 FROM agent_steps WHERE goal_id=$1`, [goalId])).rowCount);
  assert.equal(rows, 1, "pause is logged once, not per retry");

  // webhook: upgrade to starter (1000 included); duplicate delivery ignored
  const sub = { id: `sub_${tag}`, customer: `cus_${tag}`, status: "active", metadata: { client_id: C, plan_code: "starter" },
    current_period_start: Math.floor(Date.now() / 1000) - 3600, current_period_end: Math.floor(Date.now() / 1000) + 86400 * 30 };
  const ev = { id: `evt_${tag}_1`, type: "customer.subscription.created", data: { object: sub } };
  assert.equal(await applyStripeEvent(ev), true);
  assert.equal(await applyStripeEvent(ev), false, "duplicate event");
  s = await getBillingState(C);
  assert.equal(s.plan.code, "starter");
  assert.equal(s.subStatus, "active");
  assert.equal(s.usedCredits, 0, "new subscription period starts fresh");
  assert.ok((await canRun(C)).canRun);

  // overage straddling the included allowance: 990 used + 30 => 20 overage
  await recordBillable({ clientId: C, kind: "usage.kilotoken", quantity: 990, idempotencyKey: "usage:a" });
  await recordBillable({ clientId: C, kind: "usage.kilotoken", quantity: 30, idempotencyKey: "usage:b" });
  s = await getBillingState(C);
  assert.equal(Math.round(s.overageCredits), 20);

  // reporter is a safe no-op without Stripe credentials
  delete process.env.STRIPE_SECRET_KEY;
  assert.deepEqual(await reportUsage(), { sent: 0, failed: 0 });

  // past_due inside grace still runs; payment_failed flips status
  await applyStripeEvent({ id: `evt_${tag}_2`, type: "invoice.payment_failed", data: { object: { customer: sub.customer } } });
  s = await getBillingState(C);
  assert.equal(s.subStatus, "past_due");
  assert.ok(s.access.canRun, "grace period");
  await tx(async (db) => { await db.query("select set_config('app.system','on',true)");
    await db.query("update subscriptions set past_due_since = now() - interval '10 days' where client_id=$1", [C]); });
  assert.equal((await canRun(C)).code, "payment");

  // cancellation drops back to the free plan
  await applyStripeEvent({ id: `evt_${tag}_3`, type: "customer.subscription.deleted", data: { object: { ...sub, status: "canceled" } } });
  assert.equal((await getBillingState(C)).plan.code, "free");

  // tenant isolation: another tenant sees none of these events
  const o = await signUp({ name: "Other", email: `other-${tag}@x.test`, password: "Passw0rdOOO", confirm: "Passw0rdOOO", company: "Other Co", profile: { country: "US", industry: "real-estate", timezone: "America/Chicago" } });
  const O = (o as any).user.client_id as string;
  assert.equal((await getBillingState(O)).usedCredits, 0);
  const leak = await tx(async (db) => { await db.query("select set_config('app.client_id',$1,true)", [O]);
    return (await db.query("select count(*)::int c from billable_events where client_id=$1", [C])).rows[0].c; });
  assert.equal(leak, 0);
  await pool.end();
});
