import assert from "node:assert/strict";
import test from "node:test";

import type { DueRun } from "../lib/automation/service";

// Two workspaces in different time zones share one install:
//   GOAL_IT=1 DATABASE_URL=... npm test
process.env.MOCK_MODE = "true";
process.env.QUEUE_DISABLED = "true";
const skip = process.env.GOAL_IT !== "1";

test("automation: each workspace on its own clock, once per slot, and only its own data", { skip }, async (t) => {
  const { signUp } = await import("../lib/auth"), { pool, one } = await import("../lib/db"), { tMany, tOne, tSql } = await import("../lib/tenant");
  const { dueRuns, listSchedules, resetScheduleTimes, runScheduled, setSchedule } = await import("../lib/automation/service");
  const { nextRun } = await import("../lib/automation/schedule");
  const { setKillSwitch } = await import("../lib/runtime/capacity");
  const { clientFor } = await import("../lib/api-route");
  const { callQueue, handleCallReport, ingestLead, startCall } = await import("../lib/leads");
  const { updateContent } = await import("../lib/content");
  t.after(() => pool.end());

  const tag = Date.now().toString(36);
  const join = async (n: string, timezone: string) => {
    const r: any = await signUp({ name: n, email: `${n}-${tag}@x.test`, password: "Passw0rdAUT", confirm: "Passw0rdAUT", company: `${n} ${tag}`, profile: { country: "US", industry: "real-estate", timezone: "America/Chicago" } });
    assert.ok(r.ok);
    await pool.query(`UPDATE clients SET timezone=$2, brand_json = brand_json || '{"city":"Austin"}' WHERE id=$1`, [r.user.client_id, timezone]);
    return { user: r.user.id as string, client: (await one<any>(`SELECT * FROM clients WHERE id=$1`, [r.user.client_id]))! };
  };
  const london = await join("london", "Europe/London"), dubai = await join("dubai", "Asia/Dubai");
  const L = london.client.id, D = dubai.client.id;
  const mine = (rows: DueRun[]) => rows.filter((r) => r.clientId === L || r.clientId === D);
  const items = (id: string) => tMany(id, `SELECT id FROM content_items`);
  const view = async (id: string, task: string) => (await listSchedules(id)).find((s) => s.task === task)!;

  await t.test("nothing runs until it is turned on", async () => {
    assert.ok((await listSchedules(L)).every((s) => !s.enabled));
    assert.equal(mine(await dueRuns(new Date(Date.now() + 30 * 864e5))).length, 0);
    await assert.rejects(setSchedule(london.client, london.user, "nonsense", true), /Unknown/);
  });

  await t.test("each runs at its own 06:00, exactly once, for itself", async () => {
    await setSchedule(london.client, london.user, "ideas", true);
    await setSchedule(dubai.client, dubai.user, "ideas", true);
    const slotL = (await view(L, "ideas")).nextRunAt!, slotD = (await view(D, "ideas")).nextRunAt!;
    assert.notEqual(slotL.getTime(), slotD.getTime());
    assert.equal(mine(await dueRuns(new Date(Math.min(+slotL, +slotD) - 1000))).length, 0, "not early");

    const now = new Date(+slotD + 1000);
    const due = mine(await dueRuns(now)).filter((r) => r.clientId === D);
    assert.equal(due.length, 1);
    const results = await Promise.all([runScheduled(due[0], now), runScheduled(due[0], now), runScheduled(due[0], now)]);
    assert.deepEqual(results.sort(), ["ok", "stale", "stale"], "three workers, one run");
    assert.equal((await items(D)).length, 5);
    assert.equal((await items(L)).length, 0, "the other workspace got nothing");
    const after = await view(D, "ideas");
    assert.equal(after.lastStatus, "ok");
    assert.equal(after.nextRunAt!.getTime(), nextRun("ideas", "Asia/Dubai", slotD).getTime());
    assert.equal(await runScheduled(due[0], now), "stale", "the same run offered again");

    assert.equal(await runScheduled({ clientId: L, task: "ideas", slot: slotL }, new Date(+slotL + 1000)), "ok");
    assert.equal((await items(L)).length, 5);
    assert.equal((await items(D)).length, 5);
    const billed = await Promise.all([L, D].map((id) => tMany(id, `SELECT id FROM billable_events`)));
    assert.deepEqual(billed.map((b) => b.length), [1, 1], "each paid for its own run");
  });

  await t.test("late, halted, suspended and switched-off runs do nothing", async () => {
    const next = async () => ({ clientId: D, task: "ideas" as const, slot: (await view(D, "ideas")).nextRunAt! });
    let run = await next();
    assert.equal(await runScheduled(run, new Date(+run.slot + 12 * 36e5)), "skipped");
    assert.match((await view(D, "ideas")).lastNote, /Missed its time/);

    await setKillSwitch(D, dubai.user, true, "test");
    run = await next();
    assert.equal(await runScheduled(run, run.slot), "skipped");
    assert.match((await view(D, "ideas")).lastNote, /kill switch/i);
    await setKillSwitch(D, dubai.user, false, "");

    run = await next();
    await pool.query(`UPDATE clients SET status='paused' WHERE id=$1`, [D]);
    assert.equal(mine(await dueRuns(run.slot)).filter((r) => r.clientId === D).length, 0);
    assert.equal(await runScheduled(run, run.slot), "stale");
    await pool.query(`UPDATE clients SET status='active' WHERE id=$1`, [D]);

    await setSchedule(dubai.client, dubai.user, "ideas", false);
    assert.equal(await runScheduled(run, run.slot), "stale");
    assert.equal((await items(D)).length, 5, "nothing was added by any of these");
  });

  await t.test("a new time zone moves the next run", async () => {
    const before = (await view(L, "ideas")).nextRunAt!;
    await pool.query(`UPDATE clients SET timezone='America/New_York' WHERE id=$1`, [L]);
    await resetScheduleTimes(L);
    const now = new Date();
    assert.equal(mine(await dueRuns(now)).length, 0);
    const after = (await view(L, "ideas")).nextRunAt!;
    assert.equal(after.getTime(), nextRun("ideas", "America/New_York", now).getTime());
    assert.notEqual(after.getTime(), before.getTime());
    await pool.query(`UPDATE clients SET timezone='Europe/London' WHERE id=$1`, [L]);
  });

  await t.test("every task completes in mock mode", async () => {
    // The ffmpeg that npm installs cannot draw text, so keep video out of this test.
    await tSql(L, `UPDATE content_items SET type='post'`);
    for (const task of ["scoring", "produce", "report", "reactivation", "competitors", "calls"] as const) {
      await setSchedule(london.client, london.user, task, true);
      const slot = (await view(L, task)).nextRunAt!;
      assert.equal(await runScheduled({ clientId: L, task, slot }, slot), "ok", `${task}: ${(await view(L, task)).lastNote}`);
    }
    assert.match((await view(L, "produce")).lastNote, /^3 posts produced/);
    assert.match((await view(L, "report")).lastNote, /Sent to 1 person/);
    assert.equal((await tMany(L, `SELECT id FROM content_items WHERE status IN ('approved','scheduled','published')`)).length, 0, "nothing published without approval");
  });

  await t.test("an API call with the shared key must name a workspace", async () => {
    const call = (q: string) => clientFor(new Request(`http://x.test/api/v1/content${q}`));
    process.env.DEFAULT_CLIENT_SLUG = london.client.slug;
    await assert.rejects(call(""), /no workspace named/);
    await assert.rejects(call("?client=nobody-here"), /workspace not found/);
    assert.equal((await call(`?client=${dubai.client.slug}`)).id, D);
    delete process.env.DEFAULT_CLIENT_SLUG;
  });

  await t.test("a call is charged per minute, once, above cost on every plan", async () => {
    // A number whose local time is inside calling hours now, whatever the time of this test.
    const hour = (tz: string) => Number(new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "numeric", hourCycle: "h23" }).format(new Date()));
    const open = Intl.supportedValuesOf("timeZone").find((z) => hour(z) >= 9 && hour(z) < 19)!;
    const client = { ...london.client, timezone: open };
    const { lead } = await ingestLead(client, { contact_name: "Pat", phone: "+447700900123", consent_basis: "web form" });
    assert.equal((await callQueue(client)).length, 1);
    const { callId, providerCallId } = await startCall(client, lead);
    assert.equal((await callQueue(client)).length, 0, "not called again a few minutes later");
    const charged = () => tMany<{ quantity: number; credits: number }>(L, `SELECT quantity::float, credits::float FROM billable_events WHERE ref=$1`, [callId]);
    assert.equal((await charged()).length, 0, "nothing for a call that has not been answered");

    const report = { call: { id: providerCallId }, durationSeconds: 240, analysis: { summary: "ok", structuredData: { outcome: "callback" } } };
    await handleCallReport(report);
    await handleCallReport(report); // providers repeat webhooks
    const [c, ...rest] = await charged();
    assert.equal(rest.length, 0);
    assert.equal(c.quantity, 4);
    const cost = await tMany<{ cost_usd: number }>(L, `SELECT cost_usd::float FROM cost_ledger WHERE pipeline='voice_call'`);
    assert.deepEqual(cost.map((x) => x.cost_usd), [0.48]);

    const plans = (await pool.query(`SELECT code, monthly_price_cents, included_credits, overage_cents_per_credit::float o FROM plans WHERE monthly_price_cents > 0`)).rows;
    for (const p of plans) {
      const cents = Math.min(p.monthly_price_cents / p.included_credits, p.o);
      assert.ok(c.credits * cents > 48, `${p.code}: ${(c.credits * cents).toFixed(1)}¢ for a call that costs 48¢`);
    }
  });

  await t.test("the campaign image cost lands on the goal", async () => {
    const { callTool, newPostId } = await import("../lib/agents/tools");
    const goal = await tOne<{ id: string }>(L, `INSERT INTO campaign_goals (client_id, objective, platforms) VALUES ($1,'Test goal','{x}') RETURNING id`, [L]);
    await callTool({ clientId: L, goalId: goal!.id, role: "creator", policy: { autopilot: false, mediumAuto: false } }, "generate_social_visual", { prompt: "a loaf", postId: newPostId() });
    assert.equal((await tMany(L, `SELECT id FROM cost_ledger WHERE pipeline='image' AND goal_id=$1`, [goal!.id])).length, 1);
  });

  await t.test("rows are invisible to the other workspace", async () => {
    assert.equal((await tMany(D, `SELECT 1 FROM workspace_schedules WHERE client_id=$1`, [L])).length, 0);
    await assert.rejects(tSql(D, `INSERT INTO workspace_schedules (client_id, task) VALUES ($1,'x')`, [L]), /row-level security/);
    await assert.rejects(updateContent(dubai.client, ((await items(L))[0] as any).id, {}, null), /not found/);
  });
});
