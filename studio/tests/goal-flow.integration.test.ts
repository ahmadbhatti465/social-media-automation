/**
 * Full goal flow against a real Postgres (mock LLM/publish). Skipped unless GOAL_IT=1.
 * DATABASE_URL must point at the non-superuser `app` role so RLS is actually enforced.
 */
import test from "node:test";
import assert from "node:assert/strict";

const RUN = process.env.GOAL_IT === "1";

test("goal flow: gate, idempotent publish, metering, tenant isolation", { skip: !RUN }, async (t) => {
  process.env.MOCK_MODE = "true";
  const { pool, one } = await import("../lib/db");
  const { withTenant } = await import("../lib/tenant");
  const { advanceGoal } = await import("../lib/goals/orchestrator");
  const { publishPost } = await import("../lib/goals/publisher");
  const { approvePost, editPost, rejectPost } = await import("../lib/goals/review");

  const slug = `it-${Date.now()}`;
  const mk = async (n: string) => (await pool.query<{ id: string }>(`INSERT INTO clients (slug, name) VALUES ($1,$1) RETURNING id`, [`${slug}-${n}`])).rows[0].id;
  const A = await mk("a");
  const B = await mk("b");

  await withTenant(A, (db) => db.query(`INSERT INTO brand_memory (client_id, kind, text) VALUES ($1,'banned_word','cheap')`, [A]));
  const goalId = await withTenant(A, async (db) => (await db.query<{ id: string }>(
    `INSERT INTO campaign_goals (client_id, objective, platforms, ends_at) VALUES ($1,'Get 50 demo requests from founders',ARRAY['linkedin','x'], now()+interval '5 days') RETURNING id`, [A])).rows[0].id);

  const status = () => withTenant(A, async (db) => (await db.query<{ status: string }>(`SELECT status FROM campaign_goals WHERE id=$1`, [goalId])).rows[0].status);
  const posts = () => withTenant(A, async (db) => (await db.query(`SELECT * FROM campaign_posts WHERE goal_id=$1 ORDER BY scheduled_at`, [goalId])).rows);

  await t.test("runs to AWAITING_APPROVAL and publishes nothing", async () => {
    for (let i = 0; i < 10; i++) { const n = await advanceGoal(A, goalId); if (n.kind !== "continue") break; }
    assert.equal(await status(), "AWAITING_APPROVAL");
    const ps = await posts();
    assert.ok(ps.length >= 2);
    assert.ok(ps.every((p) => p.risk_tier === "HIGH" && p.approval_status === "pending" && p.publish_status === "none"));
  });

  await t.test("unapproved post can never be published", async () => {
    const [p] = await posts();
    assert.equal(await publishPost(A, p.id), "skipped");
  });

  await t.test("edit re-runs the critic (banned word blocks approval)", async () => {
    const [p] = await posts();
    const r = await editPost(A, p.id, "This is so cheap you will love it");
    assert.equal(r.passed, false);
    await assert.rejects(approvePost(A, null, p.id), /failed the brand/);
    assert.equal((await editPost(A, p.id, "A clean, honest post.")).passed, true);
  });

  await t.test("approving all schedules and publishes exactly once", async () => {
    const ps = await posts();
    let last;
    for (const p of ps.slice(0, -1)) last = await approvePost(A, null, p.id);
    assert.equal(last?.advance, false); // one still pending
    assert.equal(last?.release.length, 1); // but what was approved is already in line
    await rejectPost(A, ps[ps.length - 1].id).then((r) => assert.equal(r.advance, true));
    assert.equal(await status(), "SCHEDULED");
    await advanceGoal(A, goalId);
    assert.equal(await status(), "PUBLISHING");
    const approved = (await posts()).filter((p) => p.approval_status === "approved");
    assert.equal(approved.length, ps.length - 1);
    // Replay the same publish job 3x concurrently: only one may post.
    const results = await Promise.all([1, 2, 3].map(() => publishPost(A, approved[0].id)));
    assert.equal(results.filter((r) => r === "published").length, 1);
    for (const p of approved.slice(1)) await publishPost(A, p.id);
    const after = await posts();
    assert.ok(after.filter((p) => p.approval_status === "approved").every((p) => p.publish_status === "published" && p.external_post_id));
    assert.equal(after.find((p) => p.approval_status === "rejected")!.publish_status, "none");
    assert.equal(await status(), "MONITORING");
  });

  await t.test("monitoring completes with metrics and recommendations", async () => {
    const n = await advanceGoal(A, goalId);
    assert.equal(n.kind, "done");
    assert.equal(await status(), "COMPLETED");
    const m = await withTenant(A, async (db) => (await db.query(`SELECT count(*)::int n FROM post_metrics`)).rows[0].n);
    assert.ok(m > 0);
    const steps = await withTenant(A, async (db) => (await db.query(`SELECT DISTINCT role FROM agent_steps WHERE goal_id=$1`, [goalId])).rows.map((r) => r.role));
    for (const r of ["strategist", "creator", "critic", "publisher", "analyst"]) assert.ok(steps.includes(r), `missing ${r} steps`);
    const tr = await withTenant(A, async (db) => (await db.query(`SELECT to_status FROM campaign_goal_transitions WHERE goal_id=$1 ORDER BY id`, [goalId])).rows.map((r) => r.to_status));
    assert.deepEqual(tr, ["RESEARCHING", "PLANNING_CONTENT", "GENERATING_ASSETS", "AWAITING_APPROVAL", "SCHEDULED", "PUBLISHING", "MONITORING", "COMPLETED"]);
  });

  await t.test("tenant isolation: RLS hides rows from other tenants and from unscoped queries", async () => {
    assert.equal(await withTenant(B, async (db) => (await db.query(`SELECT count(*)::int n FROM campaign_goals`)).rows[0].n), 0);
    assert.equal(await withTenant(B, async (db) => (await db.query(`SELECT count(*)::int n FROM agent_steps WHERE goal_id=$1`, [goalId])).rows[0].n), 0);
    assert.equal((await one<{ n: number }>(`SELECT count(*)::int n FROM campaign_posts`))!.n, 0); // no tenant set
    await assert.rejects(withTenant(B, (db) => db.query(`INSERT INTO campaign_goals (client_id, objective) VALUES ($1,'x')`, [A])));
  });

  await t.test("autopilot publishes without a human only for critic-passed posts", async () => {
    await withTenant(B, (db) => db.query(`INSERT INTO workspace_settings (client_id, autopilot_mode) VALUES ($1,true)`, [B]));
    const g = await withTenant(B, async (db) => (await db.query<{ id: string }>(`INSERT INTO campaign_goals (client_id, objective, platforms, autopilot) VALUES ($1,'Grow newsletter signups','{linkedin}',true) RETURNING id`, [B])).rows[0].id);
    let n;
    for (let i = 0; i < 10; i++) { n = await advanceGoal(B, g); if (n.kind !== "continue") break; }
    assert.equal(n!.kind, "schedule");
    const st = await withTenant(B, async (db) => (await db.query(`SELECT status FROM campaign_goals WHERE id=$1`, [g])).rows[0].status);
    assert.equal(st, "PUBLISHING");
  });

  await pool.end();
});
