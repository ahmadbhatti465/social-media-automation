import assert from "node:assert/strict";
import test from "node:test";

// Real Postgres as the least-privilege `app` role:  GOAL_IT=1 DATABASE_URL=... npm test
process.env.MOCK_MODE = process.env.MOCK_MODE ?? "true";
process.env.QUEUE_DISABLED = "true";

test("runtime: tools, approvals, limits, resume, billing, isolation", { skip: process.env.GOAL_IT !== "1" }, async () => {
  const { pool } = await import("../lib/db");
  const { signUp } = await import("../lib/auth");
  const { withTenant } = await import("../lib/tenant");
  const { createAgent } = await import("../lib/runtime/agents");
  const { advanceRun, startRun, cancelRun } = await import("../lib/runtime/engine");
  const { decideApproval, listPendingApprovals, expireApprovals } = await import("../lib/runtime/approvals");
  const tag = Date.now().toString(36);

  const a = await signUp({ name: "Run Owner", email: `run-${tag}@x.test`, password: "Passw0rdRRR", confirm: "Passw0rdRRR", company: "Run Co", profile: { country: "US", industry: "real-estate", timezone: "America/Chicago" } });
  const o = await signUp({ name: "Other", email: `runo-${tag}@x.test`, password: "Passw0rdOOO", confirm: "Passw0rdOOO", company: "Other Co", profile: { country: "US", industry: "real-estate", timezone: "America/Chicago" } });
  assert.ok(a.ok && o.ok);
  const C = (a as any).user.client_id as string, U = (a as any).user.id as string, O = (o as any).user.client_id as string;

  // This test needs 3 agents; Free allows 2. Subscribe this tenant only, so no shared plan row changes.
  const { activateMockPlan } = await import("../lib/billing/subscriptions");
  await activateMockPlan(C, "starter");
  await pool.query(`UPDATE clients SET postal_address='1 Main St, Austin' WHERE id=$1`, [C]); // outreach email must show one

  const agentId = await createAgent(C, U, { name: "Mailer", tool_allowlist: ["current_time", "send_email"], outcome_tools: ["send_email"], autonomy: "manual", max_steps: 20 }, "email-outreach");
  const mail = { to: ["lead@example.com"], subject: "Hello", body: "Hi there" };

  /** Runs the engine like the worker would, until it waits, delays or finishes. */
  const drive = async (runId: string, max = 30) => {
    for (let i = 0; i < max; i++) {
      const n = await advanceRun(C, runId);
      if (n.kind !== "continue") return n.kind;
    }
    throw new Error("did not settle");
  };
  const run = (id: string) => withTenant(C, async (db) => (await db.query(`SELECT status, result, error, steps_count FROM runs WHERE id=$1`, [id])).rows[0]);
  const events = (id: string) => withTenant(C, async (db) => (await db.query<{ event_kind: string }>(`SELECT event_kind FROM billable_events WHERE client_id=$1 AND ref=$2 ORDER BY event_kind`, [C, id])).rows.map((r) => r.event_kind));
  const steps = (id: string) => withTenant(C, async (db) => (await db.query<{ kind: string; status: string; message: string }>(`SELECT kind, status, message FROM run_steps WHERE run_id=$1 ORDER BY seq`, [id])).rows);

  // ── approve path ──
  const s1 = await startRun({ clientId: C, agentId, instruction: "Email the lead", actor: { type: "user", id: U }, idempotencyKey: `k-${tag}`,
    mockScript: [{ tool: "current_time" }, { tool: "send_email", input: mail }] });
  const dupe = await startRun({ clientId: C, agentId, instruction: "Email the lead", actor: { type: "user", id: U }, idempotencyKey: `k-${tag}` });
  assert.equal(dupe.runId, s1.runId);
  assert.equal(dupe.created, false, "idempotent start");

  assert.equal(await drive(s1.runId), "wait");
  assert.equal((await run(s1.runId)).status, "AWAITING_APPROVAL");
  const pending = await listPendingApprovals(C);
  assert.equal(pending.length, 1);
  assert.equal(pending[0].tool, "send_email");
  assert.equal((await listPendingApprovals(O)).length, 0, "other tenant sees nothing");
  assert.ok((await steps(s1.runId)).some((s) => s.kind === "tool" && /current_time/.test(s.message)), "LOW tool ran without approval");
  assert.ok(!(await steps(s1.runId)).some((s) => s.kind === "tool" && /send_email/.test(s.message)), "HIGH tool has NOT run");

  assert.equal(await decideApproval(C, pending[0].id, { id: U, role: "owner" }, "approved", "looks fine"), null);
  assert.equal(await decideApproval(C, pending[0].id, { id: U, role: "owner" }, "rejected", ""), "That request was already decided or has expired.", "a decision is final");
  assert.equal(await drive(s1.runId), "done");
  const r1 = await run(s1.runId);
  assert.equal(r1.status, "SUCCEEDED");
  assert.match(r1.result, /Mock run complete/);
  assert.ok((await steps(s1.runId)).some((s) => s.kind === "tool" && /send_email/.test(s.message) && /approved/.test(s.message)));
  assert.deepEqual(await events(s1.runId), ["outcome.tool_success", "task.run_succeeded"]);

  // ── reject path: model is told, run still completes, no outcome billed ──
  const s2 = await startRun({ clientId: C, agentId, instruction: "Email the lead again", actor: { type: "user", id: U }, mockScript: [{ tool: "send_email", input: mail }] });
  assert.equal(await drive(s2.runId), "wait");
  const p2 = (await listPendingApprovals(C))[0];
  await decideApproval(C, p2.id, { id: U, role: "owner" }, "rejected", "not now");
  assert.equal(await drive(s2.runId), "done");
  assert.equal((await run(s2.runId)).status, "SUCCEEDED");
  assert.ok(!(await steps(s2.runId)).some((s) => s.kind === "tool" && /send_email/.test(s.message)), "rejected tool never ran");
  assert.deepEqual(await events(s2.runId), ["task.run_succeeded"]);

  // ── invalid input and non-allowlisted tools come back to the model as errors ──
  const s3 = await startRun({ clientId: C, agentId, instruction: "Bad calls", actor: { type: "user", id: U },
    mockScript: [{ tool: "send_email", input: { to: "nope" } }, { tool: "delete_everything", input: {} }] });
  assert.equal(await drive(s3.runId), "done");
  assert.equal((await run(s3.runId)).status, "SUCCEEDED");
  assert.equal((await listPendingApprovals(C)).length, 0, "invalid call never reaches approval");

  // ── step limit ──
  const tight = await createAgent(C, U, { name: "Tight", tool_allowlist: ["current_time"], max_steps: 3 }, "custom");
  const s4 = await startRun({ clientId: C, agentId: tight, instruction: "Loop forever", actor: { type: "user", id: U },
    mockScript: Array.from({ length: 10 }, () => ({ tool: "current_time" })) });
  assert.equal(await drive(s4.runId), "done");
  assert.equal((await run(s4.runId)).status, "FAILED");
  assert.match((await run(s4.runId)).error, /step limit/);

  // ── autonomy "auto" + workspace autopilot runs HIGH tools unattended; workspace "off" still blocks ──
  const auto = await createAgent(C, U, { name: "Auto", tool_allowlist: ["send_email"], autonomy: "auto" }, "custom");
  const s5 = await startRun({ clientId: C, agentId: auto, instruction: "Send it", actor: { type: "user", id: U }, mockScript: [{ tool: "send_email", input: mail }] });
  assert.equal(await drive(s5.runId), "wait", "workspace autopilot is off, so auto agents still need approval");
  await withTenant(C, (db) => db.query(`INSERT INTO workspace_settings (client_id, autopilot_mode, medium_auto) VALUES ($1,true,true) ON CONFLICT (client_id) DO UPDATE SET autopilot_mode=true`, [C]));
  const s6 = await startRun({ clientId: C, agentId: auto, instruction: "Send it", actor: { type: "user", id: U }, mockScript: [{ tool: "send_email", input: mail }] });
  assert.equal(await drive(s6.runId), "done");
  assert.equal((await run(s6.runId)).status, "SUCCEEDED");
  await withTenant(C, (db) => db.query(`UPDATE workspace_settings SET autopilot_mode=false WHERE client_id=$1`, [C]));

  // ── interrupted HIGH call is never silently re-run ──
  const s7 = await startRun({ clientId: C, agentId: auto, instruction: "Send it", actor: { type: "user", id: U }, mockScript: [{ tool: "send_email", input: mail }] });
  await drive(s7.runId); // waits for approval (autopilot is off again)
  const [appr] = (await listPendingApprovals(C)).filter((x) => x.run_id === s7.runId);
  await decideApproval(C, appr.id, { id: U, role: "owner" }, "approved", "");
  await withTenant(C, (db) => db.query(
    `UPDATE runs SET calls = (SELECT jsonb_agg(jsonb_set(c, '{state}', '"running"')) FROM jsonb_array_elements(calls) c) WHERE id=$1`, [s7.runId]));
  assert.equal(await drive(s7.runId), "done");
  const st7 = await steps(s7.runId);
  assert.ok(!st7.some((s) => s.kind === "tool" && /send_email/.test(s.message)), "not executed again");
  assert.equal((await run(s7.runId)).status, "SUCCEEDED");

  // ── cancel + expiry ──
  const s8 = await startRun({ clientId: C, agentId, instruction: "Cancel me", actor: { type: "user", id: U }, mockScript: [{ tool: "send_email", input: mail }] });
  assert.equal(await drive(s8.runId), "wait");
  assert.equal(await cancelRun(C, s8.runId, { type: "user", id: U }), true);
  assert.equal((await run(s8.runId)).status, "CANCELED");
  assert.equal((await advanceRun(C, s8.runId)).kind, "done");

  const s9 = await startRun({ clientId: C, agentId, instruction: "Let it expire", actor: { type: "user", id: U }, mockScript: [{ tool: "send_email", input: mail }] });
  await drive(s9.runId);
  await withTenant(C, (db) => db.query(`UPDATE approval_requests SET expires_at = now() - interval '1 minute' WHERE run_id=$1`, [s9.runId]));
  await expireApprovals(); // sweeps every tenant, so assert on our row rather than on the count
  assert.equal(await withTenant(C, async (db) => (await db.query(`SELECT status FROM approval_requests WHERE run_id=$1`, [s9.runId])).rows[0].status), "expired");
  assert.equal(await drive(s9.runId), "done");
  assert.equal((await run(s9.runId)).status, "SUCCEEDED");
  assert.ok(!(await steps(s9.runId)).some((s) => s.kind === "tool" && /send_email/.test(s.message)), "expired approval never executes");

  // ── step log is append-only for the app role ──
  await assert.rejects(withTenant(C, (db) => db.query(`DELETE FROM run_steps WHERE run_id=$1`, [s1.runId])), /permission denied/);

  // ── paused agent ──
  await withTenant(C, (db) => db.query(`UPDATE agents SET status='paused' WHERE id=$1`, [tight]));
  await assert.rejects(startRun({ clientId: C, agentId: tight, instruction: "Nope nope", actor: { type: "user", id: U } }), /paused/);
  await pool.end();
});
