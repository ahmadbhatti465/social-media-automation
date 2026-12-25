import assert from "node:assert/strict";
import test from "node:test";

// Proves audit findings C1/C3 are closed: the legacy real-estate tables now
// enforce RLS, and the legacy data functions are tenant-scoped. Run as the
// least-privilege `app` role so RLS is real:  GOAL_IT=1 DATABASE_URL=... npm test
process.env.MOCK_MODE = process.env.MOCK_MODE ?? "true";
process.env.QUEUE_DISABLED = "true";

test("legacy tables: RLS isolation + tenant-scoped access", { skip: process.env.GOAL_IT !== "1" }, async () => {
  const { signUp } = await import("../lib/auth");
  const { ingestLead, markDnc } = await import("../lib/leads");
  const { getLead, listLeads } = await import("../lib/queries");
  const { withTenant } = await import("../lib/tenant");
  const tag = Date.now().toString(36);

  const a = await signUp({ name: "A Owner", email: `leg-a-${tag}@x.test`, password: "Passw0rdAAA", confirm: "Passw0rdAAA", company: "A Co", profile: { country: "US", industry: "real-estate", timezone: "America/Chicago" } });
  const b = await signUp({ name: "B Owner", email: `leg-b-${tag}@x.test`, password: "Passw0rdBBB", confirm: "Passw0rdBBB", company: "B Co", profile: { country: "US", industry: "real-estate", timezone: "America/Chicago" } });
  assert.ok(a.ok && b.ok);
  const A = (a as any).user.client_id as string;
  const B = (b as any).user.client_id as string;
  const clientA = { id: A } as any;

  // Tenant A creates a lead.
  const { lead } = await ingestLead(clientA, { contact_name: "Pat", email: `pat-${tag}@x.test`, phone: "+15125550123" });
  assert.ok(lead.id);

  // IDOR closed: A reads it, B cannot.
  assert.equal((await getLead(lead.id, A))?.id, lead.id, "owner can read its lead");
  assert.equal(await getLead(lead.id, B), null, "other tenant cannot read the lead");

  // RLS defense-in-depth: even a raw SELECT with no client predicate, run in
  // tenant B's context, returns nothing for A's lead.
  const crossRaw = await withTenant(B, async (db) =>
    (await db.query(`SELECT id FROM leads WHERE id = $1`, [lead.id])).rows);
  assert.equal(crossRaw.length, 0, "RLS hides A's lead from B even without a WHERE client_id");

  // ...and A's own context sees it through RLS.
  const ownRaw = await withTenant(A, async (db) =>
    (await db.query(`SELECT id FROM leads WHERE id = $1`, [lead.id])).rows);
  assert.equal(ownRaw.length, 1, "RLS allows the owner");

  // markDnc is tenant-scoped: B cannot DNC A's lead; A can.
  await assert.rejects(() => markDnc(lead.id, B, "evil"), /not found/, "cross-tenant DNC is refused");
  assert.ok((await getLead(lead.id, A))!.dnc_at === null, "lead not DNC'd by the failed cross-tenant call");
  await markDnc(lead.id, A, "customer asked");
  assert.ok((await getLead(lead.id, A))!.dnc_at !== null, "owner DNC applied");

  // List views are scoped.
  assert.equal((await listLeads(A)).length, 1, "A sees its lead");
  assert.equal((await listLeads(B)).length, 0, "B sees none of A's leads");
});

test("legacy content.approve is atomic — concurrent approvals post once", { skip: process.env.GOAL_IT !== "1" }, async () => {
  const { signUp } = await import("../lib/auth");
  const { approve } = await import("../lib/content");
  const { withTenant } = await import("../lib/tenant");
  const tag = Date.now().toString(36);

  const a = await signUp({ name: "C Owner", email: `leg-c-${tag}@x.test`, password: "Passw0rdCCC", confirm: "Passw0rdCCC", company: "C Co", profile: { country: "US", industry: "real-estate", timezone: "America/Chicago" } });
  assert.ok(a.ok);
  const C = (a as any).user.client_id as string;
  const client = { id: C, slug: `c-${tag}`, name: "C Co", brokerage: "", license_no: "", timezone: "America/Chicago", brand_json: {}, monthly_cost_cap_usd: 1000 } as any;

  // A compliant, ready-to-approve content item plus a connected account so the
  // winning approval can actually publish (mock Postiz).
  const id = await withTenant(C, async (db) => {
    await db.query(
      `INSERT INTO social_accounts (client_id, platform, status, postiz_integration_id)
       VALUES ($1,'instagram','connected','mock-instagram')
       ON CONFLICT (client_id, platform) DO UPDATE SET status='connected', postiz_integration_id='mock-instagram'`,
      [C]);
    return (await db.query<{ id: string }>(
      `INSERT INTO content_items (client_id, type, status, pillar, hook, caption, platform_targets, compliance_jsonb)
       VALUES ($1,'post','pending_approval','faq','Hook','A friendly compliant caption with no banned words. Equal Housing Opportunity.', ARRAY['instagram'], '{"passed":true,"flags":[]}'::jsonb)
       RETURNING id`, [C])).rows[0].id;
  });

  // Two approvals race. The atomic status claim must let exactly one proceed;
  // the other must short-circuit to "already" and never post a second time.
  const [r1, r2] = await Promise.allSettled([approve(client, id, null), approve(client, id, null)]);
  const modes = [r1, r2].map((r) => (r.status === "fulfilled" ? (r.value as any).mode : `rej:${(r as any).reason?.message}`));
  const winners = modes.filter((m) => m !== "already").length;
  assert.equal(winners, 1, `exactly one approval may win the claim, got modes ${JSON.stringify(modes)}`);

  const status = await withTenant(C, async (db) => (await db.query<{ status: string }>(`SELECT status FROM content_items WHERE id=$1`, [id])).rows[0].status);
  assert.ok(["scheduled", "published"].includes(status), `content should be live once, status=${status}`);
});
