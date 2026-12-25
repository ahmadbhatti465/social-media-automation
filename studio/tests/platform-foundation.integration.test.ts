import assert from "node:assert/strict";
import test from "node:test";

// Needs a real Postgres with db/schema.sql applied, connecting as the
// least-privilege `app` role:  GOAL_IT=1 DATABASE_URL=... npm test
process.env.MOCK_MODE = process.env.MOCK_MODE ?? "true";

test("platform foundation: tenancy, keys, audit, invites", { skip: process.env.GOAL_IT !== "1" }, async () => {
  const { sql, one, tx, pool } = await import("../lib/db");
  const { checkApiAuth } = await import("../lib/api-tenant");
  const { generateKey } = await import("../lib/api-keys");
  const { clientFor } = await import("../lib/api-route");
  const { audit } = await import("../lib/audit");
  const m = await import("../lib/members");
  const { signUp } = await import("../lib/auth");
  const tag = Date.now().toString(36);
  const a = await signUp({ name: "Alice A", email: `alice-${tag}@a.test`, password: "Passw0rdAAA", confirm: "Passw0rdAAA", company: "A Co", profile: { country: "US", industry: "real-estate", timezone: "America/Chicago" } });
  const b = await signUp({ name: "Bob B", email: `bob-${tag}@b.test`, password: "Passw0rdBBB", confirm: "Passw0rdBBB", company: "B Co", profile: { country: "US", industry: "real-estate", timezone: "America/Chicago" } });
  assert.ok(a.ok && b.ok);
  const A = (a as any).user.client_id, B = (b as any).user.client_id;

  // membership created for owner
  const mem = await tx(async (db) => { await db.query("select set_config('app.client_id',$1,true)", [A]); return (await db.query("select role from memberships")).rows; });
  assert.deepEqual(mem.map((r: any) => r.role), ["owner"]);

  // RLS: tenant A cannot see B's memberships; unset sees none
  const cross = await tx(async (db) => { await db.query("select set_config('app.client_id',$1,true)", [A]); return (await db.query("select count(*)::int c from memberships where client_id=$1", [B])).rows[0].c; });
  assert.equal(cross, 0);
  assert.equal((await sql("select count(*)::int c from memberships")).rows[0].c, 0);

  // API key: create under tenant A, authenticate, pinned to A even if ?client=B-slug
  const g = generateKey();
  await tx(async (db) => { await db.query("select set_config('app.client_id',$1,true)", [A]);
    await db.query("insert into api_keys (client_id,name,prefix,key_hash,scopes) values ($1,'t',$2,$3,'{read}')", [A, g.prefix, g.hash]); });
  const bslug = (await one<{ slug: string }>("select slug from clients where id=$1", [B]))!.slug;
  const req = new Request(`http://x/api/v1/leads?client=${bslug}`, { headers: { "x-api-key": g.key } });
  assert.equal(await checkApiAuth(req, "read"), null);
  assert.equal((await clientFor(req)).id, A, "key pins tenant, ignores ?client=");
  const w = await checkApiAuth(new Request("http://x", { headers: { "x-api-key": g.key } }), "write");
  assert.equal(w?.status, 403, "read key cannot write");
  const bad = await checkApiAuth(new Request("http://x", { headers: { "x-api-key": g.key.slice(0, -1) + "x" } }), "read");
  assert.equal(bad?.status, 401);

  // audit append-only for app role
  await audit({ clientId: A, actor: { type: "user", id: "u" }, action: "test.event" });
  const ev = await tx(async (db) => { await db.query("select set_config('app.client_id',$1,true)", [A]); return (await db.query("select action from audit_log")).rows.map((r: any) => r.action); });
  assert.ok(ev.includes("auth.signup") && ev.includes("test.event"));
  await assert.rejects(tx(async (db) => { await db.query("select set_config('app.client_id',$1,true)", [A]); await db.query("delete from audit_log"); }), /permission denied/);

  // invite -> accept -> role change guardrails
  const { link } = await m.createInvite({ clientId: A, actorId: (a as any).user.id, actorRole: "owner", email: `carol-${tag}@a.test`, role: "approver", appUrl: "http://x", clientName: "A Co" });
  const token = link.split("/").pop()!;
  assert.equal((await m.previewInvite(token))?.role, "approver");
  await assert.rejects(m.createInvite({ clientId: A, actorId: "x", actorRole: "admin", email: "d@a.test", role: "admin", appUrl: "http://x", clientName: "A" }), /cannot grant/);
  const acc = await m.acceptInvite(token, "Carol", "Passw0rdCCC");
  assert.ok(acc.ok);
  assert.equal((await m.acceptInvite(token, "Carol2", "Passw0rdCCC")).ok, false, "single use");
  const { members } = await m.listMembers(A);
  assert.equal(members.length, 2);
  await m.changeRole(A, { id: (a as any).user.id, role: "owner" }, (acc as any).userId, "viewer");
  await assert.rejects(m.changeRole(A, { id: (acc as any).userId, role: "viewer" }, (a as any).user.id, "viewer"), /cannot/);
  await assert.rejects(m.removeMember(A, { id: (a as any).user.id, role: "owner" }, (a as any).user.id), /yourself/);
  assert.equal((await m.listMembers(B)).members.length, 1);
  await pool.end();
});
