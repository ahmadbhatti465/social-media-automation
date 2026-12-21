/** Native OAuth connections, real-metrics path, comment engagement, brand-memory RAG. Needs GOAL_IT=1 + Postgres as the `app` role. */
import test from "node:test";
import assert from "node:assert/strict";

const RUN = process.env.GOAL_IT === "1";
process.env.MOCK_MODE = "true";
process.env.PLATFORM_LIMITS_JSON = JSON.stringify({ x: { capacity: 1000, refillPerSec: 1000 } }); // bucket behaviour is covered in platforms.test.ts
process.env.X_CLIENT_ID = "x-id"; process.env.X_CLIENT_SECRET = "x-secret";
process.env.APP_URL = "https://app.example.com";

type Call = { url: string; method: string; body: string; auth: string };

test("native platforms + memory (DB)", { skip: !RUN }, async (t) => {
  const { pool } = await import("../lib/db");
  const { withTenant } = await import("../lib/tenant");
  const { saveConnection, getConnection, listConnections } = await import("../lib/platforms/connections");
  const { advanceGoal } = await import("../lib/goals/orchestrator");
  const { approvePost } = await import("../lib/goals/review");
  const { publishPost } = await import("../lib/goals/publisher");
  const { resolveReply } = await import("../lib/goals/engage");
  const { addMemory, retrieve, listMemory, activeModel } = await import("../lib/memory");
  const { resetBuckets } = await import("../lib/platforms/bucket");

  const slug = `nat-${Date.now()}`;
  const mk = async (n: string) => (await pool.query<{ id: string }>(`INSERT INTO clients (slug, name) VALUES ($1,$1) RETURNING id`, [`${slug}-${n}`])).rows[0].id;
  const A = await mk("a");
  const B = await mk("b");

  // ── fake X API ────────────────────────────────────────────────────────────
  const calls: Call[] = [];
  let tokenRefreshes = 0;
  let commentFeed: { id: string; text: string; author_id: string }[] = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (url: string | URL, init?: RequestInit) => {
    const u = String(url);
    if (!u.startsWith("https://api.x.com")) return realFetch(url, init);
    const headers = (init?.headers ?? {}) as Record<string, string>;
    calls.push({ url: u, method: init?.method ?? "GET", body: String(init?.body ?? ""), auth: headers.Authorization ?? "" });
    const ok = (b: unknown) => new Response(JSON.stringify(b), { status: 200 });
    if (u.endsWith("/oauth2/token")) { tokenRefreshes++; return ok({ access_token: `fresh-${tokenRefreshes}`, refresh_token: `rot-${tokenRefreshes}`, expires_in: 7200 }); }
    if (u.endsWith("/tweets") && init?.method === "POST") return ok({ data: { id: `tw${calls.length}` } });
    if (u.includes("/tweets/search/recent")) return ok({ data: commentFeed });
    if (/\/tweets\/tw\d+\?/.test(u)) return ok({ data: { public_metrics: { impression_count: 4321, like_count: 30, retweet_count: 5, reply_count: 2, quote_count: 0, bookmark_count: 1 }, non_public_metrics: { url_link_clicks: 17 } } });
    return new Response("unexpected " + u, { status: 500 });
  }) as typeof fetch;
  t.after(() => { globalThis.fetch = realFetch; });

  await t.test("tokens are stored encrypted, listed without secrets, isolated per tenant", async () => {
    await saveConnection(A, "x", { accountRef: "u1", accessToken: "plain-access", refreshToken: "plain-refresh", expiresAt: new Date(Date.now() + 3600_000), scopes: ["tweet.write"], meta: { username: "acme" } });
    const raw = (await pool.query(`SELECT token_enc, refresh_enc FROM social_connections WHERE client_id=$1`, [A])).rows;
    // superuser-free read above is blocked by RLS for the app role when no tenant is set, so read through the tenant
    const rows = await withTenant(A, async (db) => (await db.query(`SELECT token_enc, refresh_enc FROM social_connections`)).rows);
    assert.equal(raw.length, 0);
    assert.ok(rows[0].token_enc.startsWith("v1:") && !rows[0].token_enc.includes("plain-access"));
    assert.ok(!rows[0].refresh_enc.includes("plain-refresh"));
    const c = await getConnection(A, "x");
    assert.equal(c?.accessToken, "plain-access");
    assert.equal(c?.meta.username, "acme");
    assert.deepEqual((await listConnections(A)).map((x) => x.label), ["acme"]);
    assert.equal(await getConnection(B, "x"), null);
    assert.equal(await getConnection(A, "linkedin"), null);
  });

  await t.test("expiring token refreshes once under concurrency and the rotated refresh token is saved", async () => {
    await saveConnection(A, "x", { accountRef: "u1", accessToken: "old", refreshToken: "old-refresh", expiresAt: new Date(Date.now() + 30_000), scopes: [], meta: { username: "acme" } });
    const got = await Promise.all([getConnection(A, "x"), getConnection(A, "x"), getConnection(A, "x")]);
    assert.equal(tokenRefreshes, 1);
    assert.ok(got.every((c) => c?.accessToken === "fresh-1" && c.refreshToken === "rot-1"));
    assert.ok(calls.find((c) => c.url.endsWith("/oauth2/token"))!.body.includes("refresh_token=old-refresh"));
    assert.equal((await getConnection(A, "x"))?.refreshToken, "rot-1");
    assert.equal(tokenRefreshes, 1); // not expiring any more
  });

  // ── full goal over a native connection ────────────────────────────────────
  const goalId = await withTenant(A, async (db) => (await db.query<{ id: string }>(
    `INSERT INTO campaign_goals (client_id, objective, platforms, ends_at) VALUES ($1,'Promote our spring launch','{x}', now()+interval '3 days') RETURNING id`, [A])).rows[0].id);
  const status = () => withTenant(A, async (db) => (await db.query<{ status: string }>(`SELECT status FROM campaign_goals WHERE id=$1`, [goalId])).rows[0].status);
  const posts = () => withTenant(A, async (db) => (await db.query(`SELECT * FROM campaign_posts WHERE goal_id=$1`, [goalId])).rows);

  await t.test("publishes through the native X API exactly once", async () => {
    for (let i = 0; i < 10; i++) { const n = await advanceGoal(A, goalId); if (n.kind !== "continue") break; }
    assert.equal(await status(), "AWAITING_APPROVAL");
    for (const p of await posts()) await approvePost(A, null, p.id);
    assert.equal(await status(), "SCHEDULED");
    const sched = await advanceGoal(A, goalId);
    assert.equal(sched.kind, "schedule");
    const before = calls.filter((c) => c.url.endsWith("/tweets") && c.method === "POST").length;
    const ps = await posts();
    const results = await Promise.all([1, 2, 3].map(() => publishPost(A, ps[0].id)));
    assert.equal(results.filter((r) => r === "published").length, 1);
    for (const p of ps.slice(1)) await publishPost(A, p.id);
    const sent = calls.filter((c) => c.url.endsWith("/tweets") && c.method === "POST").slice(before);
    assert.equal(sent.length, ps.length); // one network call per post despite 3x replay
    assert.ok(sent.every((c) => c.auth === "Bearer fresh-1"));
    assert.ok((await posts()).every((p) => p.publish_status === "published" && /^tw\d+$/.test(p.external_post_id)));
    assert.equal(await status(), "MONITORING");
  });

  await t.test("monitoring stores REAL metrics from the platform, not mock numbers", async () => {
    resetBuckets();
    commentFeed = [
      { id: "c1", text: "How much does it cost?", author_id: "someone" },
      { id: "c2", text: "Great post", author_id: "other" },
      { id: "c3", text: "Is this available in Canada?", author_id: "u1" }, // our own account: ignored
    ];
    const next = await advanceGoal(A, goalId);
    assert.equal(next.kind, "done");
    assert.equal(await status(), "COMPLETED");
    const m = await withTenant(A, async (db) => (await db.query(`SELECT * FROM post_metrics`)).rows);
    assert.ok(m.length >= 1);
    assert.ok(m.every((r) => r.impressions === 4321 && r.clicks === 17 && r.engagements === 38));
  });

  const replies = () => withTenant(A, async (db) => (await db.query(`SELECT * FROM comment_replies WHERE goal_id=$1 ORDER BY comment_id`, [goalId])).rows);

  await t.test("comments are triaged; FAQ queued for a human, own/non-FAQ comments not replied to", async () => {
    const rows = await replies();
    const byId = Object.fromEntries(rows.map((r) => [r.comment_id, r]));
    assert.equal(byId.c1.status, "pending");
    assert.equal(byId.c1.is_faq, true);
    assert.equal(byId.c2.status, "skipped");
    assert.equal(byId.c3, undefined); // own comment never stored
    assert.equal(calls.filter((c) => c.method === "POST" && c.body.includes("in_reply_to_tweet_id")).length, 0); // auto-reply is off by default
  });

  await t.test("human send posts a reply once; double-send and edited banned words are rejected", async () => {
    const pending = (await replies()).find((r) => r.status === "pending")!;
    await withTenant(A, (db) => db.query(`INSERT INTO brand_memory (client_id, kind, text) VALUES ($1,'banned_word','guarantee')`, [A]));
    await assert.rejects(resolveReply(A, pending.id, "send", "We guarantee it"), /brand checks/);
    await resolveReply(A, pending.id, "send", "Thanks! DM us for details.");
    await assert.rejects(resolveReply(A, pending.id, "send"), /already handled/);
    const rep = calls.filter((c) => c.method === "POST" && c.body.includes("in_reply_to_tweet_id"));
    assert.equal(rep.length, 1);
    assert.deepEqual(JSON.parse(rep[0].body).reply, { in_reply_to_tweet_id: "c1" });
    assert.equal((await replies()).find((r) => r.id === pending.id)!.status, "sent");
  });

  await t.test("auto-reply only fires when enabled AND medium-risk is allowed", async () => {
    const { engageComments } = await import("../lib/goals/engage");
    const post = (await posts())[0];
    const p = { id: post.id, platform: "x", external_post_id: post.external_post_id };
    commentFeed = [{ id: "c10", text: "Where can I sign up?", author_id: "z" }];
    const base = { autopilot: false, mediumAuto: false };
    let r = await engageComments(A, goalId, p, { ...base, autoReply: true }); // enabled but medium gate closed
    assert.deepEqual([r.autoSent, r.queued], [0, 1]);
    commentFeed = [{ id: "c11", text: "What does it cost?", author_id: "z" }];
    r = await engageComments(A, goalId, p, { ...base, mediumAuto: true, autoReply: false }); // gate open, feature off
    assert.deepEqual([r.autoSent, r.queued], [0, 1]);
    commentFeed = [{ id: "c12", text: "When does it launch?", author_id: "z" }];
    const before = calls.filter((c) => c.body.includes("in_reply_to_tweet_id")).length;
    r = await engageComments(A, goalId, p, { ...base, mediumAuto: true, autoReply: true });
    assert.deepEqual([r.autoSent, r.queued], [1, 0]);
    assert.equal(calls.filter((c) => c.body.includes("in_reply_to_tweet_id")).length, before + 1);
    const again = await engageComments(A, goalId, p, { ...base, mediumAuto: true, autoReply: true });
    assert.equal(again.new, 0); // no duplicates on the next poll
    assert.equal((await replies()).find((x) => x.comment_id === "c12")!.auto_sent, true);
  });

  await t.test("brand memory: relevant entries rank first, tone is always present, tenants are isolated", async () => {
    assert.match(activeModel(), /^hash-/);
    await addMemory(A, "tone", "Warm, direct, plain English. Never salesy.");
    await addMemory(A, "product", "Pricing: the Starter plan is $29 per month for teams up to five people.");
    await addMemory(A, "product", "Our office dog is named Biscuit and loves autumn walks.");
    await addMemory(A, "visual_token", "Photography uses soft natural light and muted green tones.");
    await addMemory(B, "product", "Tenant B secret pricing is $999.");
    const { items } = await retrieve(A, "How much does the starter plan cost per month for a team?", { k: 2 });
    assert.match(items[0].text, /Starter plan/);
    assert.ok(items.some((i) => i.kind === "tone"));
    assert.ok(items.every((i) => !i.text.includes("Tenant B")));
    assert.equal((await listMemory(B)).length, 1);
    const none = await retrieve(B, "pricing", { k: 3 });
    assert.ok(none.items.every((i) => i.text.includes("Tenant B")));
  });

  await t.test("memory with no vector is backfilled on the next search and a top post is remembered", async () => {
    await withTenant(A, (db) => db.query(`INSERT INTO brand_memory (client_id, kind, text) VALUES ($1,'product','Warranty covers parts and labour for two years.')`, [A]));
    const { items } = await retrieve(A, "how long is the warranty", { k: 1 });
    assert.match(items[0].text, /Warranty/);
    const mem = await listMemory(A);
    assert.ok(mem.some((m) => m.kind === "top_post"), "analyst should have saved the best post");
  });

  globalThis.fetch = realFetch;
  await pool.end();
});
