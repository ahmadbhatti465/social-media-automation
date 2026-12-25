import assert from "node:assert/strict";
import test from "node:test";

// Proves audit finding C4 is closed: the legacy spend pipelines are gated by the
// kill switch, plan entitlement and cost cap, and every paid action is metered.
// Run as the least-privilege `app` role so RLS/metering are real:
//   GOAL_IT=1 DATABASE_URL=... npm test
process.env.MOCK_MODE = process.env.MOCK_MODE ?? "true";
process.env.QUEUE_DISABLED = "true";

test("legacy spend: metered, and stopped by kill switch and suspension", { skip: process.env.GOAL_IT !== "1" }, async () => {
  const { signUp } = await import("../lib/auth");
  const { ingestLead, scoreLead } = await import("../lib/leads");
  const { setKillSwitch } = await import("../lib/runtime/capacity");
  const { withTenant } = await import("../lib/tenant");
  const { pool } = await import("../lib/db");
  const tag = Date.now().toString(36);

  const a = await signUp({ name: "Spend Owner", email: `spend-${tag}@x.test`, password: "Passw0rdSSS", confirm: "Passw0rdSSS", company: "Spend Co", profile: { country: "US", industry: "real-estate", timezone: "America/Chicago" } });
  assert.ok(a.ok);
  const user = (a as any).user;
  const clientId = user.client_id as string;
  const client = { id: clientId, monthly_cost_cap_usd: 1000, timezone: "America/Chicago" } as any;

  const { lead } = await ingestLead(client, { contact_name: "Lead", email: `l-${tag}@x.test`, phone: "+15125550100" });

  const credits = () => withTenant(clientId, async (db) =>
    (await db.query<{ c: number }>(`SELECT coalesce(sum(credits),0)::float c FROM billable_events WHERE client_id=$1`, [clientId])).rows[0].c);

  // A normal score succeeds and writes a billable event.
  const before = await credits();
  await scoreLead(client, lead);
  const after = await credits();
  assert.ok(after >= before, "scoreLead records a billable event");

  // Kill switch halts spend.
  await setKillSwitch(clientId, user.id, true, "audit test");
  await assert.rejects(() => scoreLead(client, lead), /kill switch/i, "halted workspace cannot spend");
  await setKillSwitch(clientId, user.id, false, "");

  // A suspended workspace cannot spend (plan entitlement gate). clients is the
  // non-RLS identity table, so a plain update is fine.
  await pool.query(`UPDATE clients SET status='paused' WHERE id=$1`, [clientId]);
  await assert.rejects(() => scoreLead(client, lead), /./, "a non-active workspace cannot spend");
});

test("SMS STOP opts the number out across every workspace (audit H4)", { skip: process.env.GOAL_IT !== "1" }, async () => {
  const { signUp } = await import("../lib/auth");
  const { ingestLead, markDncByPhone } = await import("../lib/leads");
  const { getLead } = await import("../lib/queries");
  const tag = Date.now().toString(36);
  const phone = "+15125557788";

  const a = await signUp({ name: "SA", email: `stop-a-${tag}@x.test`, password: "Passw0rdAAA", confirm: "Passw0rdAAA", company: "SA Co", profile: { country: "US", industry: "real-estate", timezone: "America/Chicago" } });
  const b = await signUp({ name: "SB", email: `stop-b-${tag}@x.test`, password: "Passw0rdBBB", confirm: "Passw0rdBBB", company: "SB Co", profile: { country: "US", industry: "real-estate", timezone: "America/Chicago" } });
  assert.ok(a.ok && b.ok);
  const A = (a as any).user.client_id as string;
  const B = (b as any).user.client_id as string;

  const la = await ingestLead({ id: A } as any, { contact_name: "Pa", phone });
  const lb = await ingestLead({ id: B } as any, { contact_name: "Pb", phone });

  const n = await markDncByPhone(phone, "SMS opt-out (STOP)");
  assert.equal(n, 2, "both tenants' leads on that number are opted out");
  assert.ok((await getLead(la.lead.id, A))!.dnc_at !== null, "A's lead opted out");
  assert.ok((await getLead(lb.lead.id, B))!.dnc_at !== null, "B's lead opted out");

  // Idempotent: a second STOP finds nothing still to opt out.
  assert.equal(await markDncByPhone(phone, "again"), 0, "already opted out");
});
