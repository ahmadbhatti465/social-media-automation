import assert from "node:assert/strict";
import test from "node:test";

// Real Postgres as the least-privilege `app` role; MIGRATION_DATABASE_URL (table owner) is needed to grant operators.
process.env.MOCK_MODE = process.env.MOCK_MODE ?? "true";
process.env.QUEUE_DISABLED = "true";
const skip = process.env.GOAL_IT !== "1";

async function setup() {
  const L = {
    db: await import("../lib/db"), auth: await import("../lib/auth"), tenant: await import("../lib/tenant"), sys: await import("../lib/ops/system"),
    errors: await import("../lib/ops/errors"), admin: await import("../lib/platform/admin"), support: await import("../lib/platform/support"),
    agents: await import("../lib/runtime/agents"), engine: await import("../lib/runtime/engine"), evals: await import("../lib/evals/service"),
    onb: await import("../lib/onboarding"), pol: await import("../lib/runtime/policies"), priv: await import("../lib/privacy"), ent: await import("../lib/billing/entitlements"),
  };
  const tag = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const mk = async (n: string) => {
    const r: any = await L.auth.signUp({ name: `${n} Owner`, email: `${n}-${tag}@x.test`, password: "Passw0rdOPS", confirm: "Passw0rdOPS", company: `${n} Co`, profile: { country: "US", industry: "real-estate", timezone: "America/Chicago" } });
    assert.ok(r.ok);
    return { C: r.user.client_id as string, U: r.user.id as string, email: r.user.email as string, user: r.user };
  };
  const { default: pg } = await import("pg");
  const asOwner = async (text: string, params: unknown[] = []) => {
    const c = new pg.Client({ connectionString: process.env.MIGRATION_DATABASE_URL });
    await c.connect();
    try { await c.query("SET search_path=app,public"); return (await c.query(text, params as never[])).rows; } finally { await c.end(); }
  };
  return { L, tag, mk, asOwner };
}
let shared: ReturnType<typeof setup> | undefined;
const ready = () => (shared ??= setup());
test.after(async () => { if (shared) await (await shared).L.db.pool.end(); });

test("errors are scrubbed, grouped, reopened, and invisible to tenants", { skip }, async () => {
  const { L, tag, mk } = await ready();
  const a = await mk("err");
  const where = `test-${tag}`;
  const boom = (n: number) => Object.assign(new Error(`job ${n} failed for jane@example.com using postgres://u:topsecret@h/db`), { name: "BoomError" });
  await L.errors.captureError(boom(1), { source: "worker", location: where, clientId: a.C, extra: { run_id: "r1" } });
  await L.errors.captureError(boom(2), { source: "worker", location: where, clientId: a.C });
  await L.errors.captureError(Object.assign(new Error("NEXT_REDIRECT"), { digest: "NEXT_REDIRECT;replace;/x;307;" }), { source: "web", location: where });
  const mine = async (s: "open" | "resolved") => (await L.errors.listErrorGroups(s, 500)).filter((g) => g.location === where);
  let [g, ...rest] = await mine("open");
  assert.equal(rest.length, 0, "one group; redirects are not errors");
  assert.equal(g.occurrences, 2);
  assert.equal(g.workspaces, 1);
  assert.doesNotMatch(JSON.stringify(await L.errors.getErrorGroup(g.fingerprint)), /topsecret|jane@/);
  assert.equal((await L.errors.errorsForWorkspace(a.C))[0].n, 2);

  await L.errors.setErrorStatus(g.fingerprint, "resolved");
  assert.equal((await mine("open")).length, 0);
  await L.errors.captureError(boom(3), { source: "worker", location: where, clientId: "00000000-0000-4000-8000-000000000000" });
  assert.equal((await mine("open"))[0].occurrences, 3, "reopened, even for a workspace that no longer exists");

  const seen = await L.tenant.withTenant(a.C, async (db) => (await db.query(`SELECT (SELECT count(*) FROM error_events)::int e, (SELECT count(*) FROM error_groups)::int g, (SELECT count(*) FROM platform_audit)::int p, (SELECT count(*) FROM support_sessions)::int s`)).rows[0]);
  assert.deepEqual(seen, { e: 0, g: 0, p: 0, s: 0 });
});

test("operators: only the owner role can grant, sessions are bound, short and visible to the customer", { skip }, async () => {
  const { L, mk, asOwner } = await ready();
  const op = await mk("oper"), other = await mk("oper2"), cust = await mk("cust");
  assert.equal(await L.admin.platformLevel(op.U), null);
  await assert.rejects(L.sys.asSystem((db) => db.query(`INSERT INTO platform_admins (user_id, level) VALUES ($1,'admin')`, [op.U])), /permission denied/, "the app role cannot make itself an operator");
  await asOwner(`INSERT INTO platform_admins (user_id, level) VALUES ($1,'admin'), ($2,'support')`, [op.U, other.U]);
  assert.equal(await L.admin.platformLevel(op.U), "admin");
  const O = { id: op.U, email: op.email, level: "admin" as const };

  await assert.rejects(L.admin.startSupportSession(O, cust.C, "hi"), /reason/);
  const s1 = await L.admin.startSupportSession(O, cust.C, "ticket 42: run is stuck");
  assert.equal((await L.support.activeSupportSession(s1, op.U))?.client_id, cust.C);
  assert.equal(await L.support.activeSupportSession(s1, other.U), null, "another operator can't use it");
  assert.equal(await L.support.activeSupportSession("not-a-uuid", op.U), null);
  const seen = await L.tenant.withTenant(cust.C, async (db) => (await db.query(`SELECT action, actor_id, meta FROM audit_log WHERE client_id=$1 AND action LIKE 'support.%'`, [cust.C])).rows);
  assert.equal(seen.length, 1);
  assert.match(seen[0].meta.reason, /ticket 42/);
  assert.doesNotMatch(JSON.stringify(seen), new RegExp(op.email));

  const s2 = await L.admin.startSupportSession(O, cust.C, "second look at it");
  assert.equal(await L.support.activeSupportSession(s1, op.U), null, "a new session replaces the old one");
  await L.sys.asSystem((db) => db.query(`UPDATE support_sessions SET expires_at = now() - interval '1 second' WHERE id=$1`, [s2]));
  assert.equal(await L.support.activeSupportSession(s2, op.U), null, "expired");
  const s3 = await L.admin.startSupportSession(O, cust.C, "third look at it");
  assert.equal(await L.admin.endSupportSession(op.U, op.email, s3), cust.C);
  assert.equal(await L.support.activeSupportSession(s3, op.U), null, "ended");
  const s4 = await L.admin.startSupportSession(O, cust.C, "fourth look at it");
  await asOwner(`DELETE FROM platform_admins WHERE user_id=$1`, [op.U]);
  assert.equal(await L.support.activeSupportSession(s4, op.U), null, "revoking an operator ends their access at once");

  await assert.rejects(L.sys.asSystem((db) => db.query(`DELETE FROM platform_audit`)), /permission denied/);
  await assert.rejects(L.sys.asSystem((db) => db.query(`UPDATE platform_audit SET action='x'`)), /permission denied/);
});

test("operators can find, inspect, suspend and requeue", { skip }, async () => {
  const { L, mk, tag } = await ready();
  const op = await mk("adm"), cust = await mk("shop");
  const O = { id: op.U, email: op.email, level: "admin" as const };
  const agent = await L.agents.createAgent(cust.C, cust.U, { name: "Helper", tool_allowlist: ["current_time"] });
  const run = (await L.engine.startRun({ clientId: cust.C, agentId: agent, instruction: "private words", actor: { type: "user", id: cust.U } })).runId;

  const found = await L.admin.listWorkspaces(`shop-${tag}`, 0);
  assert.deepEqual(found.rows.map((r) => r.id), [cust.C]);
  assert.equal(found.rows[0].open_runs, 1);
  assert.equal((await L.admin.listWorkspaces("%", 0)).rows.length, 0, "wildcards are literal");
  const w = await L.admin.getWorkspace(cust.C);
  assert.equal(w?.openRuns[0].id, run);
  assert.doesNotMatch(JSON.stringify(w), /private words/, "task text needs a support session");
  assert.equal(await L.admin.getWorkspace("nope"), null);

  await L.admin.requeueRun(O, cust.C, run);
  await assert.rejects(L.admin.requeueRun(O, op.C, run), /Only queued or running/, "a run is only found in its own workspace");

  const before = process.env.BILLING_ENFORCE;
  process.env.BILLING_ENFORCE = "false";
  try {
    assert.equal((await L.ent.canRun(cust.C)).canRun, true);
    await L.admin.setWorkspaceSuspended(O, cust.C, true, "chargeback received");
    assert.equal((await L.ent.canRun(cust.C)).canRun, false, "suspension holds even with billing off");
    assert.equal((await L.engine.advanceRun(cust.C, run)).kind, "delay");
    await assert.rejects(L.engine.startRun({ clientId: cust.C, agentId: agent, instruction: "more work", actor: { type: "user", id: cust.U } }), /Workspace is paused/);
    await L.admin.setWorkspaceSuspended(O, cust.C, false, "resolved with customer");
    assert.equal((await L.ent.canRun(cust.C)).canRun, true);
  } finally { if (before === undefined) delete process.env.BILLING_ENFORCE; else process.env.BILLING_ENFORCE = before; }
  const log = (await L.admin.listPlatformAudit(500)).filter((r) => r.client_id === cust.C).map((r) => r.action);
  assert.deepEqual(log.sort(), ["run.requeue", "workspace.reactivate", "workspace.suspend"]);
});

test("evaluations run dry, grade every case, flag regressions; versions can be restored", { skip }, async () => {
  const { L, mk } = await ready();
  const a = await mk("eval"), b = await mk("evalb");
  await L.tenant.withTenant(a.C, (db) => db.query(`INSERT INTO webhook_endpoints (client_id, url, secret_enc) VALUES ($1,'https://hooks.example.com/x','x')`, [a.C]));
  const agent = await L.agents.createAgent(a.C, a.U, { name: "Echo", system_prompt: "v1 prompt", tool_allowlist: ["current_time", "send_email"] });
  const mkCase = (name: string, instruction: string, checks: object) => L.evals.addCase(a.C, a.U, agent, { name, instruction, checks: { contains: [], ...checks } });
  // The mock model echoes the instruction, so answers are predictable.
  const good = await mkCase("echo", "say hello world", { contains: ["hello"] });
  await mkCase("needs tool", "what time is it", { tools_called: ["current_time"] });
  await mkCase("rubric", "be polite to me", { rubric: "is polite" });
  await assert.rejects(mkCase("empty", "no checks here", {}), /at least one check/);
  await assert.rejects(mkCase("echo", "same name again", { contains: ["x"] }), /already exists/);
  await assert.rejects(L.evals.addCase(b.C, b.U, agent, { name: "x1", instruction: "foreign", checks: { contains: ["x"] } }), /not found/, "another tenant's agent");

  const drive = async () => {
    const ids = await L.tenant.withTenant(a.C, async (db) => (await db.query<{ id: string }>(`SELECT id FROM runs WHERE client_id=$1 AND source='eval' AND status IN ('QUEUED','RUNNING')`, [a.C])).rows);
    for (const { id } of ids) for (let i = 0; i < 10; i++) if ((await L.engine.advanceRun(a.C, id)).kind !== "continue") break;
  };
  await L.evals.startEval(a.C, a.U, agent);
  await assert.rejects(L.evals.startEval(a.C, a.U, agent), /already running/);
  assert.equal((await L.evals.evalHistory(a.C, agent)).runs[0].status, "running");
  await drive();
  let h = await L.evals.evalHistory(a.C, agent);
  assert.equal(h.runs[0].status, "done");
  const by = (n: string) => h.latest.find((r) => r.case_name === n)!;
  assert.equal(by("echo").status, "passed");
  assert.deepEqual([by("needs tool").status, by("needs tool").details], ["failed", ["did not use current_time"]]);
  assert.equal(by("rubric").status, "error", "mock mode never invents a verdict");
  assert.ok(by("echo").run_id && !by("echo").regressed);

  const side = await L.tenant.withTenant(a.C, async (db) => (await db.query(
    `SELECT (SELECT count(*) FROM webhook_deliveries WHERE client_id=$1)::int hooks, (SELECT count(*) FROM billable_events WHERE client_id=$1 AND type<>'usage')::int billed, (SELECT count(*) FROM runs WHERE client_id=$1 AND mode<>'dry_run')::int live`, [a.C])).rows[0]);
  assert.deepEqual(side, { hooks: 0, billed: 0, live: 0 });

  // Same case, now failing: a regression. History keeps the old expectations.
  await L.tenant.withTenant(a.C, (db) => db.query(`UPDATE eval_cases SET checks = checks || '{"contains":["goodbye"]}' WHERE id=$1`, [good]));
  await L.agents.updateAgent(a.C, a.U, agent, { name: "Echo", system_prompt: "v2 prompt", tool_allowlist: ["current_time"] });
  await L.evals.startEval(a.C, a.U, agent);
  await drive();
  h = await L.evals.evalHistory(a.C, agent);
  assert.deepEqual([h.runs[0].agent_version, h.runs[1].agent_version, h.runs[1].passed], [2, 1, 1]);
  assert.ok(by("echo").regressed);
  assert.ok(!by("needs tool").regressed, "failing both times is not a regression");

  const third = await L.evals.startEval(a.C, a.U, agent);
  await L.evals.cancelEval(a.C, a.U, third);
  h = await L.evals.evalHistory(a.C, agent);
  assert.deepEqual([h.runs[0].status, h.runs[0].errored], ["done", 3]);

  await L.agents.restoreVersion(a.C, a.U, agent, 1);
  const now = await L.agents.getAgent(a.C, agent);
  assert.deepEqual([now?.version, now?.system_prompt, now?.tool_allowlist], [3, "v1 prompt", ["current_time", "send_email"]]);
  assert.deepEqual((await L.agents.listVersions(a.C, agent)).map((v) => v.version), [3, 2, 1]);
  assert.equal((await L.agents.listVersions(b.C, agent)).length, 0);
  const dump: any = await L.priv.exportWorkspace(a.C);
  assert.deepEqual([dump.agent_versions.length, dump.eval_cases.length, dump.eval_runs.length, dump.eval_results.length], [3, 3, 3, 9]);
});

test("onboarding follows real progress and can be skipped", { skip }, async () => {
  const { L, mk } = await ready();
  const a = await mk("onb");
  const left = async () => (await L.onb.getOnboarding(a.C)).steps.filter((s) => !s.optional && !s.done).map((s) => s.id);
  assert.equal(await L.onb.shouldOnboard(a.user), true, "new signups are guided");
  assert.equal(await L.onb.shouldOnboard({ ...a.user, role: "viewer" }), false);
  assert.deepEqual(await left(), ["workspace", "agent", "test", "guardrails"]);
  await assert.rejects(L.onb.nameWorkspace(a.C, a.U, { name: "Shop", company: "", city: "", timezone: "Mars/Base" }), /time zone/);
  await L.onb.nameWorkspace(a.C, a.U, { name: " My  Shop ", company: "Co", city: "", timezone: "Europe/Paris" });
  assert.equal((await L.db.one<{ name: string }>(`SELECT name FROM clients WHERE id=$1`, [a.C]))?.name, "My Shop");
  const agent = await L.agents.createAgent(a.C, a.U, { name: "First", tool_allowlist: ["current_time"] });
  const { runId } = await L.engine.startRun({ clientId: a.C, agentId: agent, instruction: "hello there", actor: { type: "user", id: a.U }, dryRun: true });
  assert.deepEqual(await left(), ["test", "guardrails"]);
  while ((await L.engine.advanceRun(a.C, runId)).kind === "continue");
  await L.pol.savePolicy(a.C, a.U, null, { max_day_usd: 10 });
  assert.deepEqual(await left(), []);
  assert.equal(await L.onb.shouldOnboard(a.user), false);

  const b = await mk("skip");
  await L.onb.dismissOnboarding(b.C);
  assert.equal(await L.onb.shouldOnboard(b.user), false);
});
