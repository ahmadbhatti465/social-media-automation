/** Client approval by private link. Needs GOAL_IT=1 + Postgres as the `app` role. */
import assert from "node:assert/strict";
import test from "node:test";

const RUN = process.env.GOAL_IT === "1";
delete process.env.REDIS_URL;
process.env.MOCK_MODE = "true";
process.env.QUEUE_DISABLED = "true";
process.env.APP_URL = "https://app.example.com";

test("client approval by link (DB)", { skip: !RUN }, async (t) => {
  const { pool } = await import("../lib/db");
  const { tMany, tOne, tSql } = await import("../lib/tenant");
  const { signUp } = await import("../lib/auth");
  const { advanceGoal } = await import("../lib/goals/orchestrator");
  const { publishPost } = await import("../lib/goals/publisher");
  const { editPost, rejectPost } = await import("../lib/goals/review");
  const { sweepPosts } = await import("../lib/goals/release");
  const L = await import("../lib/approval-links");
  const tag = Date.now().toString(36), DAY = 864e5;

  // Mail in demo mode is printed, so listen to that.
  const mails: string[] = [];
  const info = console.info;
  console.info = (...a: unknown[]) => { const s = a.join(" "); if (s.startsWith("[email:mock]")) mails.push(s); };
  t.after(() => { console.info = info; });

  const make = async (n: string) => {
    const r = await signUp({ name: `${n} Owner`, email: `${n}-${tag}@client.test`, password: "Passw0rdAAA", confirm: "Passw0rdAAA", company: `${n} Bakery`, profile: { country: "US", industry: "general", timezone: "UTC" } });
    assert.ok(r.ok);
    return { id: (r as any).user.client_id as string, user: (r as any).user.id as string };
  };
  const A = await make("a"), B = await make("b");
  for (const c of [A.id, B.id]) await tSql(c, `INSERT INTO subscriptions (client_id, plan_code, status) VALUES ($1,'scale','active') ON CONFLICT (client_id) DO UPDATE SET plan_code='scale', status='active'`, [c]); // several campaigns need more than the free credits
  t.after(() => pool.query(`DELETE FROM clients WHERE id = ANY($1)`, [[A.id, B.id]]));
  const run = async (c: string, g: string) => { let n; for (let i = 0; i < 12; i++) { n = await advanceGoal(c, g); if (n.kind !== "continue") break; } return n!; };
  const campaign = async (c: string) => {
    const g = (await tOne<{ id: string }>(c, `INSERT INTO campaign_goals (client_id, objective, platforms, ends_at) VALUES ($1,'Bring more people to the bakery','{linkedin,x}', now()+interval '7 days') RETURNING id`, [c]))!.id;
    await run(c, g);
    return g;
  };
  const posts = (c: string, g: string) => tMany<any>(c, `SELECT * FROM campaign_posts WHERE goal_id=$1 ORDER BY scheduled_at, id`, [g]);
  const status = async (c: string, g: string) => (await tOne<{ status: string }>(c, `SELECT status FROM campaign_goals WHERE id=$1`, [g]))!.status;
  const link = (c: string, id: string) => tOne<any>(c, `SELECT * FROM approval_links WHERE id=$1`, [id]);
  const token = (id: string) => L.approvalUrl(id).split("/").at(-1)!;
  const seen = (r: any) => r.posts.filter(L.isOpen).map((p: any) => ({ id: p.id, version: L.fingerprint(p) }));

  const g = await campaign(A.id);
  await t.test("the team hears that drafts are ready, once", async () => {
    assert.equal(await status(A.id, g), "AWAITING_APPROVAL");
    assert.equal(mails.filter((m) => /ready to check/.test(m)).length, 1);
  });

  const { id } = await L.sendForApproval(A.id, A.user, g, { name: "Maria", email: "maria@client.test" });
  await t.test("wrong, changed, old and cancelled addresses open nothing", async () => {
    assert.match(mails.at(-1)!, /to=maria@client\.test .*ready for your approval/);
    const good = token(id);
    assert.ok(await L.openReview(good));
    for (const bad of ["", "x", id, `${id}.`, `${id}.wrong`, `${good}x`, `${good}.x`, good.replace(id, B.id)]) assert.equal(await L.openReview(bad), null, bad);
    assert.equal(await L.openReview(good, new Date(Date.now() + 15 * DAY)), null);
    const raw = JSON.stringify(await link(A.id, id));
    assert.ok(!raw.includes(good.split(".")[1]), "the table alone cannot open a link");
    const other = await L.sendForApproval(A.id, A.user, g, { name: "", email: "" });
    await L.cancelLink(A.id, A.user, other.id);
    assert.equal(await L.openReview(token(other.id)), null);
    assert.equal((await L.approveByLink(token(other.id), [])).error.length > 0, true);
  });

  await t.test("opening it changes nothing", async () => {
    const before = JSON.stringify([await posts(A.id, g), await link(A.id, id)]);
    await L.openReview(token(id)); await L.openReview(token(id));
    assert.equal(JSON.stringify([await posts(A.id, g), await link(A.id, id)]), before);
  });

  await t.test("it reaches one campaign only", async () => {
    const gb = await campaign(B.id);
    const [theirs] = await posts(B.id, gb);
    const r = await L.approveByLink(token(id), [{ id: theirs.id, version: L.fingerprint(theirs) }]);
    assert.equal(r.done, 0);
    assert.match((await L.askForChange(token(id), theirs.id, "change it please")).error, /no longer here/);
    assert.equal((await posts(B.id, gb))[0].approval_status, "pending");
    assert.equal((await posts(B.id, gb))[0].change_note, "");
    assert.equal(await tOne(B.id, `SELECT 1 FROM approval_links WHERE id=$1`, [id]), null);
  });

  await t.test("one approved post goes out on time while others wait; pressing twice counts once", async () => {
    const r = (await L.openReview(token(id)))!;
    assert.ok(r.posts.length >= 3);
    const first = seen(r)[0];
    const both = await Promise.all([L.approveByLink(token(id), [first]), L.approveByLink(token(id), [first])]);
    assert.deepEqual(both.map((b) => b.error), ["", ""]);
    const p = (await posts(A.id, g)).find((x) => x.id === first.id);
    assert.deepEqual([p.approval_status, p.publish_status, p.approved_by], ["approved", "queued", null]);
    assert.equal(await status(A.id, g), "AWAITING_APPROVAL");
    assert.equal(await publishPost(A.id, p.id, { onTime: true }), "skipped", "not before its time");
    await tSql(A.id, `UPDATE campaign_posts SET scheduled_at=now() WHERE id=$1`, [p.id]);
    assert.equal(await publishPost(A.id, p.id, { onTime: true }), "published");
    assert.equal(await status(A.id, g), "AWAITING_APPROVAL");
    const log = await tMany<any>(A.id, `SELECT meta FROM audit_log WHERE action='post.approved_by_client' AND target=$1`, [p.id]);
    assert.equal(log[0].meta.by, "Maria");
  });

  await t.test("a change comes back to the team, is remembered, and shows as done", async () => {
    const r = (await L.openReview(token(id)))!, p = r.posts.filter(L.isOpen)[0];
    assert.match((await L.askForChange(token(id), p.id, "no")).error, /what should be different/);
    assert.equal((await L.askForChange(token(id), p.id, "Please never mention discounts")).done, 1);
    const old = L.fingerprint(p);
    assert.match((await L.approveByLink(token(id), [{ id: p.id, version: old }])).error, /still working/);
    assert.ok((await tMany<any>(A.id, `SELECT text FROM brand_memory WHERE kind='lesson'`)).some((m) => /never mention discounts/.test(m.text)));
    const n = mails.length;
    await L.sweepApprovalLinks();
    assert.equal(mails.length, n, "a few minutes, in case more follows");
    await L.sweepApprovalLinks(new Date(Date.now() + 11 * 60_000));
    assert.match(mails.at(-1)!, /1 to change/);
    await L.sweepApprovalLinks(new Date(Date.now() + 12 * 60_000));
    assert.equal(mails.length, n + 1);

    await editPost(A.id, p.id, `${p.body}\nFresh every morning.`);
    const again = (await L.openReview(token(id)))!.posts.find((x) => x.id === p.id)!;
    assert.ok(L.isOpen(again) && again.change_done_at);
    assert.match((await L.approveByLink(token(id), [{ id: p.id, version: old }])).error, /changed while you were reading/);
    assert.equal((await posts(A.id, g)).find((x) => x.id === p.id).approval_status, "pending", "an approval of the old text does not count for the new one");
  });

  await t.test("reminders after 2 and 4 days, by day, then the team is told, once each", async () => {
    const sent = new Date((await link(A.id, id)).sent_at);
    const day = (n: number, hour: number) => new Date(Date.UTC(sent.getUTCFullYear(), sent.getUTCMonth(), sent.getUTCDate() + n, hour));
    const go = async (at: Date) => { const n = mails.length; await L.sweepApprovalLinks(at); return mails.slice(n).filter((m) => m.includes("a Bakery")); };
    assert.equal((await go(day(1, 12))).length, 0);
    assert.equal((await go(day(3, 3))).length, 0, "not at night");
    assert.match((await go(day(3, 12)))[0], /to=maria.*Reminder/);
    assert.equal((await go(day(3, 13))).length, 0);
    assert.match((await go(day(5, 12)))[0], /to=maria.*Reminder/);
    assert.match((await go(day(7, 12)))[0], new RegExp(`to=a-${tag}@client.test .*has not answered`));
    assert.equal((await go(day(8, 12))).length, 0);
  });

  await t.test("approve all finishes the campaign, and late posts are spread out", async () => {
    await tSql(A.id, `UPDATE campaign_posts SET scheduled_at = now() - interval '3 days' WHERE goal_id=$1 AND approval_status='pending'`, [g]);
    const r = (await L.openReview(token(id)))!;
    const out = await L.approveByLink(token(id), seen(r));
    assert.deepEqual([out.error, out.done], ["", r.posts.filter(L.isOpen).length]);
    assert.ok((await link(A.id, id)).finished_at);
    assert.equal(await status(A.id, g), "SCHEDULED");
    await run(A.id, g);
    assert.equal(await status(A.id, g), "PUBLISHING");
    const waiting = (await posts(A.id, g)).filter((p) => p.publish_status === "queued");
    assert.ok(waiting.every((p) => p.scheduled_at > new Date()));
    for (const a of waiting) for (const b of waiting) if (a.id !== b.id && a.platform === b.platform) assert.ok(Math.abs(a.scheduled_at - b.scheduled_at) >= 2 * 36e5, "two at once");
    for (const p of waiting) await publishPost(A.id, p.id);
    assert.equal(await status(A.id, g), "MONITORING");
    assert.equal((await run(A.id, g)).kind, "done");
    assert.equal(await status(A.id, g), "COMPLETED");
  });

  await t.test("everything already out when the last one is refused: the campaign still ends", async () => {
    const g2 = await campaign(A.id), l2 = await L.sendForApproval(A.id, A.user, g2, { name: "Maria", email: "" });
    const all = seen(await L.openReview(token(l2.id)));
    await L.approveByLink(token(l2.id), all.slice(0, -1));
    for (const p of (await posts(A.id, g2)).filter((x) => x.publish_status === "queued")) await publishPost(A.id, p.id);
    await rejectPost(A.id, all.at(-1)!.id);
    await run(A.id, g2);
    assert.equal(await status(A.id, g2), "COMPLETED");
  });

  await t.test("posts nobody decides are closed after 30 days, and approved ones are not touched", async () => {
    const g3 = await campaign(A.id);
    await sweepPosts();
    assert.equal(await status(A.id, g3), "AWAITING_APPROVAL");
    await sweepPosts(new Date(Date.now() + 60 * DAY));
    assert.equal(await status(A.id, g3), "FAILED");
    assert.ok((await posts(A.id, g3)).every((p) => /nobody approved/.test(p.last_error)));
  });
});
