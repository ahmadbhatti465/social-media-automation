/** A campaign published through Postiz, end to end against a strict stand-in. Needs GOAL_IT=1 + Postgres as the `app` role. */
import assert from "node:assert/strict";
import test from "node:test";

import { fakePostiz } from "./fake-postiz";

const RUN = process.env.GOAL_IT === "1";
delete process.env.REDIS_URL;
process.env.MOCK_MODE = "false";
process.env.QUEUE_DISABLED = "true";
process.env.APP_URL = "https://app.example.com";
process.env.POSTIZ_API_KEY = "pk-test";
process.env.PLATFORM_LIMITS_JSON = JSON.stringify({ postiz: { capacity: 1000, refillPerSec: 1000 }, "postiz-read": { capacity: 1000, refillPerSec: 1000 } });

test("publishing through Postiz (DB)", { skip: !RUN }, async (t) => {
  const tag = Date.now().toString(36);
  const fake = await fakePostiz([
    { id: `fb-${tag}`, identifier: "facebook", name: "Acme page", profile: "acme" }, { id: `ig-${tag}`, identifier: "instagram", name: "Acme IG", profile: "acme.ig" },
    { id: `x-${tag}`, identifier: "x", name: "Other firm", profile: "other" },
  ]);
  t.after(() => fake.close());
  process.env.POSTIZ_API_URL = fake.url;
  const { pool } = await import("../lib/db");
  const { tMany, tSql, tOne } = await import("../lib/tenant");
  const { assignChannel, assignedChannels, removeChannel } = await import("../lib/platform/channels");
  const { publishPost } = await import("../lib/goals/publisher");
  const { checkChannels, confirmPosts, readNumbers } = await import("../lib/goals/postiz-sync");
  const { bestPost } = await import("../lib/results");

  const mk = async (n: string) => (await pool.query<{ id: string }>(`INSERT INTO clients (slug, name) VALUES ($1,$1) RETURNING id`, [`pz-${n}-${tag}`])).rows[0].id;
  const A = await mk("a"), B = await mk("b");
  // The sync looks at every workspace, so leftovers would show up in the next run.
  t.after(() => pool.query(`DELETE FROM clients WHERE id = ANY($1)`, [[A, B]]));
  const admin = (await pool.query<{ id: string }>(`INSERT INTO users (client_id, email, name, role) VALUES ($1,$2,'Op','owner') RETURNING id`, [A, `op-${tag}@x.test`])).rows[0].id;
  const op = { id: admin, email: `op-${tag}@x.test`, level: "admin" as const };
  const goal = async (c: string) => (await tOne<{ id: string }>(c, `INSERT INTO campaign_goals (client_id, objective, platforms, status) VALUES ($1,'Sell more bread','{meta,instagram}','PUBLISHING') RETURNING id`, [c]))!.id;
  const post = async (c: string, g: string, platform: string, media = "https://app.example.com/api/media/p.png") =>
    (await tOne<{ id: string }>(c, `INSERT INTO campaign_posts (goal_id, client_id, platform, hook, body, media_url, scheduled_at, approval_status, publish_status) VALUES ($1,$2,$3,'Fresh bread','Fresh bread today',$4,now(),'approved','queued') RETURNING id`, [g, c, platform, media]))!.id;
  const read = (c: string, id: string) => tOne<any>(c, `SELECT * FROM campaign_posts WHERE id=$1`, [id]);

  await t.test("a channel belongs to one workspace", async () => {
    await assignChannel(op, A, `fb-${tag}`);
    await assignChannel(op, A, `ig-${tag}`);
    await assert.rejects(assignChannel(op, B, `fb-${tag}`), /another workspace/);
    assert.deepEqual((await assignedChannels(A)).map((c) => c.platform), ["facebook", "instagram"]);
    assert.deepEqual(await assignedChannels(B), []);
  });

  const g = await goal(A);
  const fb = await post(A, g, "meta"), ig = await post(A, g, "instagram");
  await t.test("a Facebook campaign post uses the Facebook channel, once", async () => {
    const r = await Promise.all([publishPost(A, fb), publishPost(A, fb)]);
    assert.deepEqual(r.sort(), ["published", "skipped"]);
    assert.equal(await publishPost(A, ig), "published");
    assert.deepEqual(fake.posts.map((p) => p.integration), [`fb-${tag}`, `ig-${tag}`]);
    const p = await read(A, fb);
    assert.deepEqual([p.published_via, p.external_post_id, p.confirmed_at], ["postiz", "pz-1", null]);
  });

  await t.test("the hourly limit puts the post back in line", async () => {
    const { resetBuckets } = await import("../lib/platforms/bucket");
    const id = await post(A, g, "meta");
    fake.limited = 1;
    await assert.rejects(publishPost(A, id, { final: true }), /rate limited/);
    assert.equal((await read(A, id)).publish_status, "queued", "even on the last attempt");
    resetBuckets();
    assert.equal(await publishPost(A, id), "published");
  });

  const billed = () => tMany(A, `SELECT ref FROM billable_events WHERE client_id=$1 AND event_kind='outcome.post_published'`, [A]);
  await t.test("live or failed is known, and charged, only when Postiz says so", async () => {
    assert.deepEqual(await confirmPosts(), { live: 0, failed: 0 });
    assert.equal((await billed()).length, 0);
    Object.assign(fake.posts[0], { state: "PUBLISHED", releaseURL: "https://facebook.com/acme/1" });
    Object.assign(fake.posts[1], { state: "ERROR", error: "The token expired" });
    assert.deepEqual(await confirmPosts(), { live: 1, failed: 1 });
    assert.equal((await read(A, fb)).post_url, "https://facebook.com/acme/1");
    const bad = await read(A, ig);
    assert.equal(bad.publish_status, "failed");
    assert.match(bad.last_error, /instagram did not publish it: The token expired/);
    assert.equal((await billed()).length, 1);
    await confirmPosts();
    assert.equal((await billed()).length, 1);
  });

  await t.test("numbers are read once a day, and make a best post", async () => {
    fake.analytics["pz-1"] = [{ label: "Impressions", data: [{ total: 500 }] }, { label: "Likes", data: [{ total: 40 }] }];
    assert.equal(await readNumbers(), 0, "too soon after posting");
    await tSql(A, `UPDATE campaign_posts SET published_at = now() - interval '1 day' WHERE id=$1`, [fb]);
    assert.equal(await readNumbers(), 1);
    assert.equal(await readNumbers(), 0, "not twice on one day");
    const { goalPosts } = await import("../lib/goals/queries");
    const row = (await goalPosts(A, g)).find((p: any) => p.id === fb);
    assert.deepEqual([row.impressions, row.engagements], [500, 40]);
    assert.equal(bestPost([{ ...row, booked: 0 }])?.id, fb);
  });

  await t.test("a channel that broke is noticed, and removing one stops posts", async () => {
    fake.channels[0].disabled = true;
    assert.equal(await checkChannels(), 1);
    assert.match((await assignedChannels(A))[0].problem, /Turned off/);
    await removeChannel(op, A, "facebook");
    const id = await post(A, g, "meta");
    assert.equal(await publishPost(A, id), "failed");
    assert.match((await read(A, id)).last_error, /no connected meta account/);
  });
});
