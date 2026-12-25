/** Voice learning, tracked links, the enquiry page and monthly results. Needs GOAL_IT=1 + Postgres as the `app` role. */
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import test from "node:test";

const RUN = process.env.GOAL_IT === "1";
const PHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148";

test("voice, links, enquiries and results (DB)", { skip: !RUN }, async (t) => {
  process.env.MOCK_MODE = "true";
  process.env.ALLOW_PRIVATE_HTTP_TOOLS = "true";
  process.env.APP_URL = "https://app.example.com";
  const { pool, one } = await import("../lib/db");
  const { tMany, tOne, tSql, withTenant } = await import("../lib/tenant");
  const { listMemory, updateMemory } = await import("../lib/memory");
  const { learnVoice } = await import("../lib/voice/learn");
  const { learnFromEdit, learnFromReason } = await import("../lib/voice/lessons");
  const { voiceOf, withVoice } = await import("../lib/voice/profile");
  const { advanceGoal } = await import("../lib/goals/orchestrator");
  const { approvePost } = await import("../lib/goals/review");
  const { publishPost } = await import("../lib/goals/publisher");
  const { goalPosts } = await import("../lib/goals/queries");
  const { followLink, cameFrom, profileLink } = await import("../lib/links");
  const { ensureForm, publicForm, saveForm, submitEnquiry, textsOf } = await import("../lib/lead-form");
  const { consentsOf, mayContact } = await import("../lib/comms/gate");
  const { ingestLead } = await import("../lib/leads");
  const { monthResults, thisMonth } = await import("../lib/results");
  const { monthlyEmailHtml } = await import("../lib/reports");
  const { exportWorkspace } = await import("../lib/privacy");
  const { getWorkspace } = await import("../lib/queries");
  t.after(() => pool.end());

  const tag = Date.now().toString(36);
  const mk = async (n: string, name: string, country: string, currency: string, tz: string) =>
    (await one<{ id: string }>(`INSERT INTO clients (slug, name, country, currency, timezone, industry) VALUES ($1,$2,$3,$4,$5,'general') RETURNING id`, [`gr-${n}-${tag}`, name, country, currency, tz]))!.id;
  const A = await mk("a", "Crumb & Co", "GB", "GBP", "Europe/London");
  const B = await mk("b", "عيادة نور", "AE", "AED", "Asia/Dubai");
  const bakery = await getWorkspace(A), clinic = await getWorkspace(B);

  const site = http.createServer((req, res) => {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(req.url === "/about" ? `<h1>About us</h1><p>We are two sisters, one oven and a cat who is not allowed in the kitchen.</p>`
      : `<title>Crumb</title><a href="/about">About</a><h1>Sourdough from Leeds</h1><p>The first tray leaves the oven at 7:40, and by nine there are usually two loaves left.</p><p>We close when the bread is gone, which on Saturdays means about eleven in the morning.</p>`);
  }).listen(0, "127.0.0.1");
  await new Promise((r) => site.once("listening", r));
  t.after(() => site.close());
  const website = `http://127.0.0.1:${(site.address() as AddressInfo).port}`;

  await t.test("learns from the website and pasted posts, quoting only what is really there", async () => {
    const r = await learnVoice(bakery, null, { website, samples: ["Rye is back on Thursday. That is the whole announcement.", "short"] });
    assert.equal(r.pages, 2);
    const v = await voiceOf(A);
    assert.ok(v.tone);
    assert.ok(v.samples.includes("Rye is back on Thursday. That is the whole announcement."));
    assert.ok(v.samples.some((s) => s.includes("7:40")));
    assert.equal(v.samples.length, 3, "one pasted post, two quotes; the five-letter one is no sample");
    assert.equal((await getWorkspace(A)).brand_json.website, website);
    assert.match(String((await withVoice(await getWorkspace(A))).brand_json.voice), /Rye is back/);
    assert.equal((await listMemory(B)).length, 0);
  });

  await t.test("reading again replaces what the website taught, but not what a person corrected", async () => {
    const tone = (await listMemory(A)).find((m) => m.kind === "tone")!;
    await updateMemory(A, tone.id, "Dry, short, a little proud.");
    await learnVoice(bakery, null, { website, samples: [] });
    const all = await listMemory(A);
    assert.ok(all.some((m) => m.text === "Dry, short, a little proud." && m.source === "you"));
    assert.equal(all.filter((m) => m.kind === "sample" && m.source === "website").length, 2, "no doubles");
    await assert.rejects(learnVoice(bakery, null, { website: "", samples: ["tiny"] }), /website, or paste/);
  });

  await t.test("edits and reasons become lessons, once each", async () => {
    assert.ok(await learnFromEdit(A, "Unlock the amazing secret of our incredible sourdough today", "Sourdough, 7:40", "p1"));
    assert.equal(await learnFromEdit(A, "Unlock the amazing secret of our incredible sourdough today", "Sourdough, 7:40", "p1"), null, "already known");
    assert.equal(await learnFromReason(A, "Never call us artisan", "p2"), true);
    assert.equal(await learnFromReason(A, "never call us ARTISAN", "p3"), false);
    assert.equal((await voiceOf(A)).lessons.length, 2);
  });

  const goal = async (id: string, platforms: string[], destination: string) =>
    (await tOne<{ id: string }>(id, `INSERT INTO campaign_goals (client_id, objective, platforms, ends_at, destination) VALUES ($1,'Fill the Saturday queue again',$2, now()+interval '3 days',$3) RETURNING id`, [id, platforms, destination]))!.id;
  const run = async (id: string, g: string) => { let n; for (let i = 0; i < 10; i++) { n = await advanceGoal(id, g); if (n.kind !== "continue") break; } return n!; };
  const g = await goal(A, ["linkedin", "instagram"], "form");

  await t.test("drafts carry their own link, a voice score, and no dead link on Instagram", async () => {
    assert.equal((await run(A, g)).kind, "wait");
    const posts = await goalPosts(A, g);
    for (const p of posts) {
      assert.equal(p.critic_json.voice, 84);
      assert.equal(/https:\/\/app\.example\.com\/l\/[a-z2-9]{7}/.test(p.body), p.platform === "linkedin", p.platform);
      assert.equal(p.tracked, p.platform === "linkedin");
    }
    const goalRow = await tOne<{ research: any }>(A, `SELECT research FROM campaign_goals WHERE id=$1`, [g]);
    assert.equal(goalRow!.research.source, "model_knowledge");
    const g2 = await goal(B, ["linkedin"], "");
    await run(B, g2);
    for (const p of await goalPosts(B, g2)) { assert.equal(p.critic_json.voice, null, "no score without a voice to compare with"); assert.doesNotMatch(p.body, /\/l\//); }
  });

  const code = async () => (await tOne<{ code: string; post_id: string }>(A, `SELECT code, post_id FROM tracked_links WHERE post_id IS NOT NULL ORDER BY created_at LIMIT 1`))!;

  await t.test("visits are counted once per person, without robots and without an address", async () => {
    const { code: c } = await code();
    const to = await followLink(c, { ip: "203.0.113.9", userAgent: PHONE });
    assert.match(to!, new RegExp(`^https://app\\.example\\.com/f/crumb-co-[a-z2-9]{5}\\?l=${c}$`));
    await followLink(c, { ip: "203.0.113.9", userAgent: PHONE });
    await followLink(c, { ip: "203.0.113.9", userAgent: "Twitterbot/1.0" });
    await followLink(c, { ip: "203.0.113.10", userAgent: PHONE });
    await followLink(c, { ip: "203.0.113.11", userAgent: PHONE }, false);
    const rows = await tMany(A, `SELECT * FROM link_visits`);
    assert.equal(rows.length, 2);
    assert.deepEqual(Object.keys(rows[0]).sort(), ["client_id", "id", "link_id", "visited_at"]);
    assert.equal(await followLink("zzzzzzz", { ip: "x", userAgent: PHONE }), null);
    assert.equal(await followLink("'; DROP", { ip: "x", userAgent: PHONE }), null);
  });

  await t.test("an enquiry becomes a lead tied to its post, with proof of exactly what was ticked", async () => {
    const { code: c, post_id } = await code();
    const form = await ensureForm(bakery);
    const f = (await publicForm(form.slug))!;
    assert.deepEqual(f.channels, ["email"], "no phone number connected, so no consent to calls or texts is asked for");
    const base = { name: "Ana", phone: "", message: "Do you do wholesale?", agreed: ["email", "call"] as any, link: c, page: "p" };
    assert.equal(await submitEnquiry(f, { ...base, email: "" }), f.texts.need_contact);
    assert.equal(await submitEnquiry(f, { ...base, email: "nope" }), f.texts.try_again);
    assert.equal(await submitEnquiry(f, { ...base, email: "Ana@Example.com" }), "");
    const lead = (await tOne<any>(A, `SELECT * FROM leads WHERE email='ana@example.com'`))!;
    assert.equal((await cameFrom(A, lead.id))!.goal_id, g);
    const consents = await consentsOf(A, lead.id);
    assert.deepEqual(consents.map((x) => [x.channel, x.how]), [["email", "written"]], "calls were not offered, so not agreed to");
    assert.equal(consents[0].wording, "Crumb & Co may email me news and offers. I can unsubscribe at any time.");
    assert.equal((await mayContact(bakery, lead, "call")).ok, false);
    assert.equal((await goalPosts(A, g)).find((p) => p.id === post_id)!.leads, 1);

    // Someone else's code, or a second visit through another link, changes nothing.
    const bCode = await profileLink(B, "instagram");
    const other = await ingestLead(bakery, { email: "x@example.com", link: bCode });
    assert.equal((other.lead as { link_id?: string | null }).link_id ?? null, null);
    await ingestLead(bakery, { email: "ana@example.com", link: await profileLink(A, "instagram") });
    assert.equal((await cameFrom(A, lead.id))!.goal_id, g, "the first link keeps the credit");
  });

  await t.test("a closed page, or a paused workspace, takes no enquiries", async () => {
    const form = await ensureForm(clinic);
    assert.match(form.slug, /^contact-/, "a name with no Latin letters still gets an address");
    assert.ok(await publicForm(form.slug));
    await assert.rejects(saveForm(clinic, { enabled: true, privacyUrl: "", texts: { ...textsOf(form), call_consent: "I agree to be called by whoever" } }), /\{business\}/);
    await assert.rejects(saveForm(clinic, { enabled: true, privacyUrl: "javascript:alert(1)", texts: {} }), /https/);
    await saveForm(clinic, { enabled: false, privacyUrl: "https://noor.example/privacy", texts: textsOf(form) });
    assert.equal(await publicForm(form.slug), null);
    await saveForm(clinic, { enabled: true, privacyUrl: "", texts: textsOf(form) });
    await pool.query(`UPDATE clients SET status='paused' WHERE id=$1`, [B]);
    assert.equal(await publicForm(form.slug), null);
    await pool.query(`UPDATE clients SET status='active' WHERE id=$1`, [B]);
  });

  await t.test("results: running totals are not added up, and money is in the customer's currency", async () => {
    const { post_id } = await code();
    for (const p of await goalPosts(A, g)) await approvePost(A, null, p.id);
    await advanceGoal(A, g);
    for (const p of await goalPosts(A, g)) await publishPost(A, p.id);
    for (const n of [100, 250, 400]) await tSql(A, `INSERT INTO post_metrics (post_id, client_id, impressions, engagements) VALUES ($1,$2,$3,$4)`, [post_id, A, n, n / 10]);
    const post = (await goalPosts(A, g)).find((p) => p.id === post_id)!;
    assert.equal(post.impressions, 400);
    assert.equal(post.engagements, 40);
    await tSql(A, `UPDATE campaign_posts SET scheduled_at=now() WHERE goal_id=$1`, [g]);
    await tSql(A, `INSERT INTO subscriptions (client_id, plan_code, status, currency) VALUES ($1,'starter','active','GBP') ON CONFLICT (client_id) DO UPDATE SET plan_code='starter', status='active', currency='GBP'`, [A]);
    const r = await monthResults(bakery, thisMonth(bakery.timezone));
    assert.equal(r.visits, 2);
    assert.equal(r.leads, 2);
    assert.equal(r.leadsFromPosts, 1);
    assert.equal(r.best!.id, post_id);
    assert.match(r.costPerLead, /^£/);
    assert.match(monthlyEmailHtml(bakery, r), /Leads that came from a post/);
    assert.equal((await monthResults(clinic, thisMonth(clinic.timezone))).leads, 0);
  });

  await t.test("the new tables are closed to other workspaces and part of the export", async () => {
    for (const table of ["lead_forms", "tracked_links", "link_visits"]) {
      assert.equal((await one<{ n: number }>(`SELECT count(*)::int n FROM ${table} WHERE client_id=$1`, [A]))!.n, 0, table);
      assert.equal((await tOne<{ n: number }>(B, `SELECT count(*)::int n FROM ${table} WHERE client_id=$1`, [A]))!.n, 0, table);
    }
    await assert.rejects(withTenant(B, (db) => db.query(`INSERT INTO tracked_links (client_id, code, target) VALUES ($1,'steal22','form')`, [A])));
    const x = await exportWorkspace(A) as Record<string, unknown[]>;
    assert.ok(x.lead_forms.length && x.tracked_links.length && x.link_visits.length);
  });
});
