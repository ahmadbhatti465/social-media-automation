/** The monthly plan. The database part needs GOAL_IT=1 + Postgres as the `app` role. */
import assert from "node:assert/strict";
import test from "node:test";

import { monthSlots, repeats, shareOf, spreadHours } from "../lib/goals/month";

const RUN = process.env.GOAL_IT === "1";
delete process.env.REDIS_URL;
process.env.MOCK_MODE = "true";
process.env.QUEUE_DISABLED = "true";
process.env.APP_URL = "https://app.example.com";

test("a month: exactly the promised posts, spread out, over every channel and subject", () => {
  for (const [n, days, channels, themes] of [[12, 31, 2, 3], [20, 28, 4, 4], [30, 28, 1, 0], [30, 31, 3, 5], [1, 30, 1, 1], [5, 6, 2, 2]] as const) {
    const p = Array.from({ length: channels }, (_, i) => `p${i}`), t = Array.from({ length: themes }, (_, i) => `t${i}`);
    const s = monthSlots(n, days, p, t), why = JSON.stringify([n, days, channels, themes]);
    assert.equal(s.length, n, why);
    assert.ok(s.every((x, i) => x.slot === i && x.dayOffset >= 0 && x.dayOffset < days && (!i || x.dayOffset >= s[i - 1]!.dayOffset)), why);
    const per = p.map((c) => s.filter((x) => x.platform === c).length);
    assert.ok(Math.max(...per) - Math.min(...per) <= 1, why);
    const gaps = s.slice(1).map((x, i) => x.dayOffset - s[i]!.dayOffset);
    if (gaps.length) assert.ok(Math.max(...gaps) - Math.min(...gaps) <= 1, `${why} uneven`);
    const hours = spreadHours(s.map((x) => ({ ...x, hour: 3 })));
    for (const a of hours) for (const b of hours) if (a.slot < b.slot && a.platform === b.platform && a.dayOffset === b.dayOffset) assert.ok(Math.abs(a.hour - b.hour) >= 3, why);
    assert.ok(hours.every((x) => x.hour >= 8 && x.hour <= 20));
  }
  const s = monthSlots(12, 31, ["a", "b"], ["t0", "t1"]);
  assert.equal(new Set(s.map((x) => x.platform + x.theme)).size, 4, "each subject reaches each channel");
  assert.deepEqual([shareOf(12, 31, 31), shareOf(12, 15, 30), shareOf(1, 5, 31), shareOf(30, 28, 28)], [12, 6, 1, 30]);
});

test("saying the same thing again is noticed", () => {
  assert.ok(repeats("The question we hear most often", ["the question we hear most often "]));
  assert.ok(repeats("The question we hear most often!", ["The one question we hear most often"]));
  assert.ok(!repeats("The first hour of our day", ["The question we hear most often"]));
  assert.ok(!repeats("Open today", ["Open late today"]));
  assert.ok(!repeats("كيف نختار القهوة", ["متى نفتح أبوابنا صباحا"]));
  assert.ok(repeats("كيف نختار القهوة الطازجة", ["كيف نختار القهوة الطازجة؟"]));
});

test("monthly plan (DB)", { skip: !RUN }, async (t) => {
  const { pool } = await import("../lib/db");
  const { tMany, tOne, tSql } = await import("../lib/tenant");
  const { signUp } = await import("../lib/auth");
  const P = await import("../lib/plans");
  const { advanceGoal } = await import("../lib/goals/orchestrator");
  const { dueRuns, listSchedules, runScheduled, setSchedule } = await import("../lib/automation/service");
  const { localTime } = await import("../lib/time");
  const tag = Date.now().toString(36);
  const mails: string[] = [], info = console.info;
  console.info = (...a: unknown[]) => { const s = a.join(" "); if (s.startsWith("[email:mock]")) mails.push(s); };
  t.after(() => { console.info = info; });
  const u = await signUp({ name: "Plan Owner", email: `plan-${tag}@client.test`, password: "Passw0rdAAA", confirm: "Passw0rdAAA", company: `Plan ${tag}`, profile: { country: "US", industry: "general", timezone: "America/New_York" } });
  assert.ok(u.ok);
  const id = u.user.client_id!, client = (await pool.query(`SELECT * FROM clients WHERE id=$1`, [id])).rows[0];
  t.after(() => pool.query(`DELETE FROM clients WHERE id=$1`, [id]));
  await tSql(id, `INSERT INTO subscriptions (client_id, plan_code, status) VALUES ($1,'scale','active') ON CONFLICT (client_id) DO UPDATE SET plan_code='scale', status='active'`, [id]);
  const input = { posts: 12, platforms: ["linkedin", "x"], objective: "Bring more people to the shop", audience: "", themes: "Our coffee\nOur people\n", destination: "form", budget: 25, startNow: false, auto: true };
  const goals = () => tMany<any>(id, `SELECT * FROM campaign_goals WHERE client_id=$1 ORDER BY created_at`, [id]);
  const run = async (g: string) => { for (let i = 0; i < 12; i++) if ((await advanceGoal(id, g)).kind !== "continue") break; };
  const at = (s: string) => new Date(s);

  await t.test("refuses what makes no sense, and cannot be switched on without a plan", async () => {
    assert.equal(await P.prepareDue(client), "No monthly plan yet.");
    await assert.rejects(setSchedule(client, u.user.id, "plan", true), /Make a monthly plan first/);
    for (const bad of [{ posts: 0 }, { posts: 31 }, { posts: 1.5 }, { platforms: [] }, { platforms: ["myspace"] }, { posts: 1 }, { objective: "x" }, { budget: 0 }, { budget: NaN }, { destination: "http://plain.test" }])
      await assert.rejects(P.savePlan(client, u.user.id, { ...input, ...bad }), Error, JSON.stringify(bad));
    assert.equal(await P.getPlan(id), null);
  });

  await t.test("prepared seven days early, once, however often it is tried", async () => {
    await P.savePlan(client, u.user.id, input, at("2027-01-10T12:00:00Z"));
    assert.equal((await listSchedules(id)).find((s) => s.task === "plan")!.enabled, true);
    assert.equal(await P.prepareDue(client, at("2027-01-25T04:30:00Z")), "Nothing to prepare today.", "still the 24th in New York");
    const notes = await Promise.all([1, 2, 3].map(() => P.prepareDue(client, at("2027-01-25T12:00:00Z"))));
    assert.equal(notes.filter((n) => /February/.test(n)).length, 1);
    await P.prepareDue(client, at("2027-01-31T12:00:00Z"));
    const [g, ...rest] = await goals();
    assert.equal(rest.length, 0);
    assert.deepEqual([g.plan_month, Number(g.cost_cap_usd)], ["2027-02", 25]);
    assert.equal(g.starts_at.toISOString(), "2027-02-01T05:00:00.000Z");
  });

  await t.test("the month has every post, in the month, without repeats, and waits for approval", async () => {
    const [g] = await goals();
    await run(g.id);
    const posts = await tMany<any>(id, `SELECT * FROM campaign_posts WHERE goal_id=$1 ORDER BY scheduled_at`, [g.id]);
    assert.equal(posts.length, 12);
    assert.equal(new Set(posts.map((p) => p.hook)).size, 12);
    assert.deepEqual([posts.filter((p) => p.platform === "x").length, posts.filter((p) => p.platform === "linkedin").length], [6, 6]);
    assert.ok(posts.every((p) => { const l = localTime(p.scheduled_at, "America/New_York"); return l.year === 2027 && l.month === 2 && l.hour >= 8 && l.hour <= 20; }));
    assert.ok(posts.every((p) => p.approval_status === "pending" && p.publish_status === "none"));
    assert.equal((await goals())[0].status, "AWAITING_APPROVAL");
    assert.equal(mails.filter((m) => /ready to check/.test(m)).length, 1);
  });

  await t.test("a month the team turned down is not written again by itself", async () => {
    const [g] = await goals();
    await tSql(id, `UPDATE campaign_goals SET status='FAILED' WHERE id=$1`, [g.id]);
    assert.equal(await P.prepareDue(client, at("2027-01-28T12:00:00Z")), "Nothing to prepare today.");
    assert.equal((await P.prepareMonth(client, { year: 2027, month: 2, key: "2027-02" }, at("2027-01-28T12:00:00Z"))).created, true, "a person can ask for it");
    assert.equal((await P.prepareMonth(client, { year: 2027, month: 2, key: "2027-02" }, at("2027-01-28T12:00:00Z"))).created, false);
  });

  await t.test("a month that keeps failing is tried three times, then a person is told", async () => {
    const now = at("2027-02-23T12:00:00Z");
    for (let i = 0; i < 5; i++) {
      await P.prepareDue(client, now);
      await tSql(id, `UPDATE campaign_goals SET status='FAILED' WHERE client_id=$1 AND plan_month='2027-03'`, [id]);
    }
    assert.equal((await goals()).filter((g) => g.plan_month === "2027-03").length, 3);
    assert.match(await P.prepareDue(client, now), /failed 3 times/);
  });

  await t.test("the budget: what was written goes on, nothing written is told", async () => {
    const g = (await P.prepareMonth(client, { year: 2027, month: 4, key: "2027-04" }, at("2027-03-28T12:00:00Z"))).id;
    while ((await tOne<any>(id, `SELECT status FROM campaign_goals WHERE id=$1`, [g]))!.status !== "GENERATING_ASSETS") await advanceGoal(id, g);
    const n = mails.length;
    await tSql(id, `INSERT INTO campaign_posts (goal_id, client_id, platform, hook, body, scheduled_at, idempotency_key, critic_json) VALUES ($1,$2,'x','Already written','Already written', '2027-04-02', $3, '{"passed":true}')`, [g, id, `plan-${tag}`]);
    await tSql(id, `INSERT INTO cost_ledger (client_id, goal_id, pipeline, cost_usd) VALUES ($1,$2,'test',26)`, [id, g]);
    await run(g);
    assert.equal((await tOne<any>(id, `SELECT status FROM campaign_goals WHERE id=$1`, [g]))!.status, "AWAITING_APPROVAL");
    assert.equal((await tMany(id, `SELECT 1 FROM campaign_posts WHERE goal_id=$1`, [g])).length, 1);
    assert.equal(mails.length, n + 1);

    const g2 = (await P.prepareMonth(client, { year: 2027, month: 5, key: "2027-05" }, at("2027-04-28T12:00:00Z"))).id;
    await advanceGoal(id, g2);
    await tSql(id, `INSERT INTO cost_ledger (client_id, goal_id, pipeline, cost_usd) VALUES ($1,$2,'test',26)`, [id, g2]);
    await advanceGoal(id, g2);
    assert.match(mails.at(-1)!, /could not be written/);
  });

  await t.test("the button makes the month it names", () => {
    const now = at("2027-01-31T23:00:00Z");
    assert.equal(P.planMonth("2027-02", "America/New_York", now).key, "2027-02");
    assert.equal(P.planMonth("2027-01", "America/New_York", now).key, "2027-01");
    for (const bad of ["2026-12", "2027-03", "", "x"]) assert.throws(() => P.planMonth(bad, "America/New_York", now), /Only this month/);
  });

  await t.test("starting now: fewer posts, and time left to approve them", async () => {
    const now = at("2027-06-15T12:00:00Z"), june = { year: 2027, month: 6, key: "2027-06" };
    await P.savePlan(client, u.user.id, { ...input, startNow: true }, now);
    assert.deepEqual(P.monthShape({ posts_per_month: 12 }, june, "America/New_York", now), { posts: 5, firstDay: 18, days: 13 });
    assert.match(await P.prepareDue(client, now), /June/);
    const g = (await goals()).find((x) => x.plan_month === "2027-06");
    assert.equal(g.starts_at.toISOString(), "2027-06-18T04:00:00.000Z");
    assert.equal(g.plan_json.slots.length, 5);
    assert.ok("why" in P.monthShape({ posts_per_month: 12 }, june, "America/New_York", at("2027-06-25T12:00:00Z")));
    assert.ok("why" in P.monthShape({ posts_per_month: 12 }, { year: 2027, month: 8, key: "2027-08" }, "America/New_York", now));
    assert.deepEqual(P.monthShape({ posts_per_month: 12 }, { year: 2027, month: 7, key: "2027-07" }, "America/New_York", at("2027-06-30T12:00:00Z")), { posts: 11, firstDay: 3, days: 29 });
  });

  await t.test("the scheduler runs it", async () => {
    await tSql(id, `UPDATE workspace_schedules SET next_run_at = date_trunc('second', now()) - interval '1 minute' WHERE client_id=$1 AND task='plan'`, [id]);
    const due = (await dueRuns()).filter((r) => r.clientId === id && r.task === "plan");
    assert.equal(due.length, 1);
    assert.deepEqual((await Promise.all([runScheduled(due[0]!), runScheduled(due[0]!)])).sort(), ["ok", "stale"]);
  });
});
