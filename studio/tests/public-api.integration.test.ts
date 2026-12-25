import assert from "node:assert/strict";
import http from "node:http";
import test from "node:test";

// Real Postgres as the least-privilege `app` role:  GOAL_IT=1 DATABASE_URL=... npm test
process.env.MOCK_MODE = process.env.MOCK_MODE ?? "true";
process.env.QUEUE_DISABLED = "true";
process.env.ALLOW_PRIVATE_HTTP_TOOLS = "true"; // lets webhooks target a localhost receiver (never honoured in production)
process.env.STUDIO_API_KEY = "legacy-shared-key";

test("public API, webhooks and workspace privacy", { skip: process.env.GOAL_IT !== "1" }, async () => {
  const db = await import("../lib/db"), auth = await import("../lib/auth"), tenant = await import("../lib/tenant");
  const agents = await import("../lib/runtime/agents"), engine = await import("../lib/runtime/engine"), appr = await import("../lib/runtime/approvals");
  const pol = await import("../lib/runtime/policies"), keys = await import("../lib/api-keys"), wh = await import("../lib/webhooks/service");
  const sign = await import("../lib/webhooks/sign"), priv = await import("../lib/privacy");
  const routes = {
    agents: await import("../app/api/public/v1/agents/route"), agent: await import("../app/api/public/v1/agents/[id]/route"),
    start: await import("../app/api/public/v1/agents/[id]/runs/route"), runs: await import("../app/api/public/v1/runs/route"),
    run: await import("../app/api/public/v1/runs/[id]/route"), cancel: await import("../app/api/public/v1/runs/[id]/cancel/route"),
    approvals: await import("../app/api/public/v1/approvals/route"), decide: await import("../app/api/public/v1/approvals/[id]/decision/route"),
    usage: await import("../app/api/public/v1/usage/route"),
  };
  const tag = Date.now().toString(36);
  const mk = async (n: string) => { const r: any = await auth.signUp({ name: `${n} Owner`, email: `${n}-${tag}@x.test`, password: "Passw0rdPPP", confirm: "Passw0rdPPP", company: `${n} Co ${tag}`, profile: { country: "US", industry: "real-estate", timezone: "America/Chicago" } }); assert.ok(r.ok); return { C: r.user.client_id as string, U: r.user.id as string }; };
  const A = await mk("pub"), B = await mk("oth");
  const mkKey = async (C: string, U: string, scopes: string[]) => {
    const g = keys.generateKey();
    await tenant.withTenant(C, (d) => d.query(`INSERT INTO api_keys (client_id,name,prefix,key_hash,scopes,created_by) VALUES ($1,'t',$2,$3,$4,$5)`, [C, g.prefix, g.hash, scopes, U]));
    return g.key;
  };
  const full = await mkKey(A.C, A.U, ["read", "agents:run", "approve", "usage:read"]);
  const readOnly = await mkKey(A.C, A.U, ["read"]);
  const otherKey = await mkKey(B.C, B.U, ["read", "agents:run"]);
  const call = async (h: (r: Request, c: any) => Promise<Response> | Response, key: string | null, path: string, init: RequestInit = {}, params: Record<string, string> = {}) => {
    const res = await h(new Request(`http://x/api/public/v1${path}`, { ...init, headers: { ...(key ? { authorization: `Bearer ${key}` } : {}), "content-type": "application/json", ...(init.headers as object) } }), { params: Promise.resolve(params) });
    return { status: res.status, body: await res.json().catch(() => null) as any, headers: res.headers };
  };

  const agentId = await agents.createAgent(A.C, A.U, { name: "Api agent", tool_allowlist: ["current_time", "send_email"], outcome_tools: ["send_email"] }, "custom");
  const mail = { to: ["lead@example.com"], subject: "Hello", body: "Hi" };

  // ── auth ──
  assert.equal((await call(routes.agents.GET, null, "/agents")).status, 401);
  assert.equal((await call(routes.agents.GET, "legacy-shared-key", "/agents")).status, 401, "shared legacy key is not accepted on the public API");
  assert.equal((await call(routes.agents.GET, "gk_aaaaaaaaaa_" + "x".repeat(43), "/agents")).status, 401);
  const listed = await call(routes.agents.GET, full, "/agents");
  assert.equal(listed.status, 200);
  assert.deepEqual(listed.body.data.map((a: any) => a.name), ["Api agent"]);
  assert.equal((await call(routes.agents.GET, otherKey, "/agents")).body.data.length, 0, "tenant B sees nothing of A");
  assert.equal((await call(routes.agent.GET, otherKey, `/agents/${agentId}`, {}, { id: agentId })).status, 404);
  assert.equal((await call(routes.start.POST, readOnly, `/agents/${agentId}/runs`, { method: "POST", body: JSON.stringify({ instruction: "do work" }) }, { id: agentId })).status, 403, "read key can't start runs");

  // ── start + idempotency ──
  const body = JSON.stringify({ instruction: "Summarise the quarter" });
  const r1 = await call(routes.start.POST, full, `/agents/${agentId}/runs`, { method: "POST", body, headers: { "idempotency-key": "k1" } }, { id: agentId });
  assert.equal(r1.status, 201);
  const r2 = await call(routes.start.POST, full, `/agents/${agentId}/runs`, { method: "POST", body, headers: { "idempotency-key": "k1" } }, { id: agentId });
  assert.equal(r2.status, 200);
  assert.equal(r2.body.id, r1.body.id, "same key → same run");
  assert.equal((await call(routes.start.POST, full, `/agents/${agentId}/runs`, { method: "POST", body: "{}" }, { id: agentId })).status, 422);
  assert.equal((await call(routes.start.POST, otherKey, `/agents/${agentId}/runs`, { method: "POST", body }, { id: agentId })).status, 404, "can't run another tenant's agent");
  for (let i = 0; i < 3; i++) if ((await engine.advanceRun(A.C, r1.body.id)).kind !== "continue") break;
  const got = await call(routes.run.GET, full, `/runs/${r1.body.id}`, {}, { id: r1.body.id });
  assert.equal(got.body.status, "SUCCEEDED");
  assert.ok(got.body.timeline.length >= 1);
  assert.equal((await call(routes.run.GET, otherKey, `/runs/${r1.body.id}`, {}, { id: r1.body.id })).status, 404);

  // ── pagination ──
  for (let i = 0; i < 3; i++) await engine.startRun({ clientId: A.C, agentId, instruction: `extra ${i} run`, actor: { type: "api_key", id: "k" }, dryRun: true });
  const p1 = await call(routes.runs.GET, full, "/runs?limit=2");
  assert.equal(p1.body.data.length, 2);
  assert.ok(p1.body.next_cursor);
  const p2 = await call(routes.runs.GET, full, `/runs?limit=2&cursor=${p1.body.next_cursor}`);
  const ids = [...p1.body.data, ...p2.body.data].map((r: any) => r.id);
  assert.equal(new Set(ids).size, ids.length, "no duplicates across pages");
  assert.equal((await call(routes.runs.GET, full, "/runs?cursor=zzz")).status, 422);
  assert.equal((await call(routes.runs.GET, full, "/runs?status=BOGUS")).status, 422);

  // ── approvals over the API; webhooks fire ──
  const received: { headers: http.IncomingHttpHeaders; body: string }[] = [];
  let failFirst = true;
  const server = http.createServer((req, res) => {
    let b = ""; req.on("data", (c) => (b += c)); req.on("end", () => {
      received.push({ headers: req.headers, body: b });
      if (failFirst) { failFirst = false; res.statusCode = 500; } else res.statusCode = 200;
      res.end("ok");
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as any).port;
  process.env.ALLOW_PRIVATE_HTTP_TOOLS = "false"; // production behaviour for the SSRF checks
  await assert.rejects(wh.createEndpoint(A.C, A.U, { url: "http://example.com/x", events: [] }), /https|only/i);
  await assert.rejects(wh.createEndpoint(A.C, A.U, { url: "https://169.254.169.254/x", events: [] }), /private/i);
  process.env.ALLOW_PRIVATE_HTTP_TOOLS = "true";
  const { id: epId, secret } = await wh.createEndpoint(A.C, A.U, { url: `http://127.0.0.1:${port}/hook`, events: ["approval.requested", "run.completed", "test.ping"] });
  assert.match(secret, /^whsec_/);
  assert.equal((await tenant.withTenant(A.C, async (d) => (await d.query(`SELECT secret_enc FROM webhook_endpoints WHERE id=$1`, [epId])).rows[0].secret_enc)).includes(secret), false, "secret stored encrypted");

  const run = await engine.startRun({ clientId: A.C, agentId, instruction: "send the mail", actor: { type: "api_key", id: "someone" }, mockScript: [{ tool: "send_email", input: mail }] });
  for (let i = 0; i < 5; i++) if ((await engine.advanceRun(A.C, run.runId)).kind !== "continue") break;
  const pend = await call(routes.approvals.GET, full, "/approvals");
  assert.equal(pend.body.data.length, 1);
  const apprId = pend.body.data[0].id;
  assert.equal((await call(routes.decide.POST, readOnly, `/approvals/${apprId}/decision`, { method: "POST", body: JSON.stringify({ decision: "approved" }) }, { id: apprId })).status, 403, "needs approve scope");
  assert.equal((await call(routes.decide.POST, full, `/approvals/${apprId}/decision`, { method: "POST", body: JSON.stringify({ decision: "maybe" }) }, { id: apprId })).status, 422);
  await pol.savePolicy(A.C, A.U, null, { approvals: { required_role: "admin" } });
  // the already-open request keeps the role it was created with (approver) → decide it
  const ok = await call(routes.decide.POST, full, `/approvals/${apprId}/decision`, { method: "POST", body: JSON.stringify({ decision: "approved", note: "via api" }) }, { id: apprId });
  assert.equal(ok.status, 200);
  assert.equal((await call(routes.decide.POST, full, `/approvals/${apprId}/decision`, { method: "POST", body: JSON.stringify({ decision: "approved" }) }, { id: apprId })).status, 409, "already decided");
  const rec = (await tenant.withTenant(A.C, async (d) => (await d.query(`SELECT decided_by, decided_via FROM approval_requests WHERE id=$1`, [apprId])).rows[0]));
  assert.equal(rec.decided_by, null);
  assert.equal(rec.decided_via, "api_key");
  for (let i = 0; i < 5; i++) if ((await engine.advanceRun(A.C, run.runId)).kind !== "continue") break;
  // an admin-only request can't be approved by a key
  const run2 = await engine.startRun({ clientId: A.C, agentId, instruction: "send another", actor: { type: "user", id: A.U }, mockScript: [{ tool: "send_email", input: mail }] });
  for (let i = 0; i < 5; i++) if ((await engine.advanceRun(A.C, run2.runId)).kind !== "continue") break;
  const adminOnly = (await call(routes.approvals.GET, full, "/approvals")).body.data[0];
  assert.equal(adminOnly.required_role, "admin");
  assert.equal((await call(routes.decide.POST, full, `/approvals/${adminOnly.id}/decision`, { method: "POST", body: JSON.stringify({ decision: "approved" }) }, { id: adminOnly.id })).status, 403, "API keys never reach admin");
  const cx = await call(routes.cancel.POST, full, `/runs/${run2.runId}/cancel`, { method: "POST" }, { id: run2.runId });
  assert.equal(cx.status, 200);
  assert.equal(cx.body.status, "CANCELED");
  assert.equal((await call(routes.cancel.POST, full, `/runs/${run2.runId}/cancel`, { method: "POST" }, { id: run2.runId })).status, 409);

  // ── webhook delivery: first attempt fails (500) → retried → delivered, signed ──
  await wh.emitEvent(A.C, "test.ping", { hello: "world" });
  let res = await wh.deliverDue(50);
  assert.ok(res.retried >= 1, "500 is retried, not dropped");
  const pending = await tenant.withTenant(A.C, async (d) => (await d.query(`SELECT count(*)::int n FROM webhook_deliveries WHERE status='pending'`)).rows[0].n);
  assert.ok(pending >= 1);
  await db.sql(`SELECT 1`); // keep pool warm
  await tenant.withTenant(A.C, (d) => d.query(`UPDATE webhook_deliveries SET next_attempt_at = now() - interval '1 second' WHERE status='pending'`));
  res = await wh.deliverDue(50);
  assert.ok(res.delivered >= 1);
  const types = received.map((r) => JSON.parse(r.body).type);
  assert.ok(types.includes("test.ping") && types.includes("approval.requested") && types.includes("run.completed"));
  const sample = received.at(-1)!;
  assert.ok(sign.verifyWebhook(secret, Number(sample.headers["x-webhook-timestamp"]), sample.body, String(sample.headers["x-webhook-signature"])), "receiver can verify the signature");
  assert.ok(!sign.verifyWebhook("whsec_wrong", Number(sample.headers["x-webhook-timestamp"]), sample.body, String(sample.headers["x-webhook-signature"])));
  const evId = JSON.parse(sample.body).id;
  assert.equal(sample.headers["x-webhook-id"], evId);
  assert.equal((await wh.deliverDue(50)).delivered, 0, "nothing is sent twice once delivered");
  // disabled endpoint stops receiving
  await wh.setEndpointEnabled(A.C, A.U, epId, false);
  assert.equal(await wh.emitEvent(A.C, "test.ping", {}), 0);
  // another tenant's events never reach this endpoint
  await wh.emitEvent(B.C, "run.completed", { run_id: "x", status: "SUCCEEDED" });
  assert.equal(received.filter((r) => r.body.includes('"run_id":"x"')).length, 0);
  server.close();

  // ── usage ──
  assert.equal((await call(routes.usage.GET, readOnly, "/usage")).status, 403);
  const u = await call(routes.usage.GET, full, "/usage");
  assert.equal(u.status, 200);
  assert.equal(u.body.plan, "free");
  assert.ok(u.body.runs_this_period >= 3);

  // ── rate limit ──
  process.env.PUBLIC_API_RATE_PER_MIN = "3";
  const spam = await mkKey(A.C, A.U, ["read"]);
  const codes: number[] = [];
  for (let i = 0; i < 5; i++) codes.push((await call(routes.agents.GET, spam, "/agents")).status);
  assert.deepEqual(codes, [200, 200, 200, 429, 429]);
  delete process.env.PUBLIC_API_RATE_PER_MIN;

  // ── export has no secrets; deletion removes tenant A only ──
  const dump = JSON.stringify(await priv.exportWorkspace(A.C));
  assert.ok(dump.includes("Api agent") && dump.includes("run.completed"));
  assert.ok(!dump.includes(secret), "signing secret not exported");
  assert.ok(!/password_hash|key_hash|secret_enc|token_enc/.test(dump), "no secret columns in export");
  assert.ok(!dump.includes(B.U));
  await assert.rejects(priv.deleteWorkspace(A.C, A.U, "wrong name"), /exactly/);
  await priv.deleteWorkspace(A.C, A.U, "pub Owner");
  const gone = await db.sql(`SELECT (SELECT count(*) FROM clients WHERE id=$1)::int c, (SELECT count(*) FROM users WHERE client_id=$1)::int u`, [A.C]);
  assert.deepEqual([gone.rows[0].c, gone.rows[0].u], [0, 0]);
  assert.equal((await call(routes.agents.GET, full, "/agents")).status, 401, "deleted workspace's keys stop working");
  assert.equal((await agents.listAgents(B.C)).length, 0);
  assert.equal((await db.sql(`SELECT count(*)::int c FROM clients WHERE id=$1`, [B.C])).rows[0].c, 1, "other tenant untouched");
  await db.pool.end();
});
