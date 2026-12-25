import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import http from "node:http";
import { gunzipSync } from "node:zlib";
import test from "node:test";

/**
 * The real worker process against real Postgres and Redis, with local stand-ins
 * for Sentry and an OpenTelemetry collector:
 *   GOAL_IT=1 REDIS_IT=1 DATABASE_URL=… REDIS_URL=… npm test
 * Uses whatever is in that Redis, so point it at an empty one.
 */
process.env.MOCK_MODE = "true";
const skip = process.env.GOAL_IT !== "1" || process.env.REDIS_IT !== "1";

const until = async <T>(what: string, fn: () => Promise<T | null | undefined | false>, ms = 30_000): Promise<T> => {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 200));
  }
};

test("an unreachable Redis is reported, not waited for", { skip, timeout: 20_000 }, async () => {
  const before = process.env.REDIS_URL;
  const { queueOverview, closeQueues } = await import("../lib/ops/queues");
  await closeQueues();
  process.env.REDIS_URL = "redis://127.0.0.1:1";
  try {
    const t0 = Date.now();
    const o = await queueOverview();
    assert.equal(o.ok, false);
    assert.ok(Date.now() - t0 < 8000);
  } finally { await closeQueues(); process.env.REDIS_URL = before; }
});

test("worker: runs finish, failures are recorded and exported, queues can be operated", { skip, timeout: 120_000 }, async (t) => {
  const got: { path: string; body: string }[] = [];
  const sink = http.createServer((req, res) => {
    const parts: Buffer[] = [];
    req.on("data", (c) => parts.push(c)).on("end", () => {
      const raw = Buffer.concat(parts);
      got.push({ path: req.url ?? "", body: (req.headers["content-encoding"] === "gzip" ? gunzipSync(raw) : raw).toString("latin1") });
      res.setHeader("content-type", "application/json"); res.end("{}");
    });
  });
  await new Promise<void>((r) => sink.listen(0, "127.0.0.1", r));
  const base = `127.0.0.1:${(sink.address() as { port: number }).port}`;

  delete process.env.QUEUE_DISABLED;
  const { signUp } = await import("../lib/auth"), { pool } = await import("../lib/db"), { withTenant } = await import("../lib/tenant");
  const { createAgent } = await import("../lib/runtime/agents"), { startRun } = await import("../lib/runtime/engine");
  const { decideApproval, listPendingApprovals } = await import("../lib/runtime/approvals"), { enqueueRun, RUN_QUEUE } = await import("../lib/runtime/queue");
  const q = await import("../lib/ops/queues"), errors = await import("../lib/ops/errors");
  const { startEval, addCase, evalHistory } = await import("../lib/evals/service");

  let worker: ChildProcess | undefined, log = "";
  const start = () => {
    worker = spawn(process.execPath, ["--import", "tsx", "worker/index.ts"], {
      env: { ...process.env, OTEL_EXPORTER_OTLP_ENDPOINT: `http://${base}`, OTEL_BSP_SCHEDULE_DELAY: "500", SENTRY_DSN: `http://public@${base}/1`, APP_RELEASE: "test-release" },
      stdio: ["ignore", "pipe", "pipe"],
    });
    worker.stdout!.on("data", (d) => { log += d; }); worker.stderr!.on("data", (d) => { log += d; });
  };
  t.after(async () => {
    worker?.kill("SIGKILL");
    sink.closeAllConnections(); sink.close();
    await q.closeQueues(); await pool.end();
    setTimeout(() => process.exit(process.exitCode ?? 0), 500).unref(); // the app's queue handles stay open by design
  });

  const r: any = await signUp({ name: "Worker Owner", email: `wrk-${Date.now().toString(36)}@x.test`, password: "Passw0rdWRK", confirm: "Passw0rdWRK", company: "W", profile: { country: "US", industry: "real-estate", timezone: "America/Chicago" } });
  const C = r.user.client_id as string, U = r.user.id as string;
  const agentId = await createAgent(C, U, { name: "Mailer", tool_allowlist: ["current_time", "send_email"] });
  const status = (id: string) => withTenant(C, async (db) => (await db.query<{ status: string }>(`SELECT status FROM runs WHERE id=$1`, [id])).rows[0].status);
  const runs = async () => { const o = await q.queueOverview(); assert.ok(o.ok, JSON.stringify(o)); return o.queues.find((x) => x.name === RUN_QUEUE)!; };

  // No worker yet: the console says so, and work waits.
  const { runId } = await startRun({ clientId: C, agentId, instruction: "Email the lead", actor: { type: "user", id: U },
    mockScript: [{ tool: "current_time" }, { tool: "send_email", input: { to: ["lead@example.com"], subject: "Hi", body: "SENTINEL-BODY" } }] });
  let v = await runs();
  assert.equal(v.workers, 0);
  assert.equal(v.counts.waiting, 1);

  // Paused: a running worker leaves the job alone.
  await q.setQueuePaused(RUN_QUEUE, true);
  start();
  await until("the worker to connect", async () => (await runs()).workers === 1);
  await new Promise((s) => setTimeout(s, 1500));
  assert.equal(await status(runId), "QUEUED");
  v = await runs();
  assert.ok(v.paused && v.counts.waiting === 1, "waiting jobs are still counted while paused");
  await q.setQueuePaused(RUN_QUEUE, false);

  await until("the approval", async () => (await status(runId)) === "AWAITING_APPROVAL");
  const [p] = await listPendingApprovals(C);
  assert.equal(await decideApproval(C, p.id, { id: U, role: "owner" }, "approved", ""), null);
  await until("the run to finish", async () => (await status(runId)) === "SUCCEEDED");

  await addCase(C, U, agentId, { name: "echo", instruction: "say hello", checks: { contains: ["hello"] } });
  await startEval(C, U, agentId);
  assert.equal((await until("the evaluation", async () => { const h = await evalHistory(C, agentId); return h.runs[0].status === "done" && h; })).latest[0].status, "passed");

  // A job that can never work: retried, then recorded once, with its reason in the console.
  await enqueueRun("not-a-workspace", "00000000-0000-4000-8000-000000000001");
  const failed = await until("the failed job", async () => (await runs()).failed.find((j) => j.clientId === "not-a-workspace"), 45_000);
  assert.match(failed.reason, /invalid client id/);
  assert.equal(failed.attempts, 3);
  const group = await until("the recorded error", async () => (await errors.listErrorGroups("open", 200)).find((g) => g.location === RUN_QUEUE && /invalid client id/.test(g.message)));
  assert.equal(group.release, "test-release");
  await assert.rejects(q.retryJob("some-other-queue", failed.id), /Unknown queue/);
  await q.removeJob(RUN_QUEUE, failed.id);
  await assert.rejects(q.retryJob(RUN_QUEUE, failed.id), /no longer in the failed list/);

  // Both exporters really received data, and none of the customer's content.
  const envelope = await until("the Sentry event", async () => got.find((x) => /\/api\/1\/envelope/.test(x.path) && /invalid client id/.test(x.body)));
  assert.doesNotMatch(envelope.body, /"(request|user|breadcrumbs|contexts|server_name)":/);
  await until("spans", async () => ["agent.step", "process agent-runs", "execute_tool send_email"].every((n) => got.some((x) => x.path === "/v1/traces" && x.body.includes(n))));
  assert.ok(!got.some((x) => /SENTINEL-BODY|lead@example\.com|Email the lead/.test(x.body)), "no task or tool content leaves the server");
  assert.doesNotMatch(log, /could not start/);
});
