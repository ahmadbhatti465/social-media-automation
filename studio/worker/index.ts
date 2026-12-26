/** Long-running agent worker: `npm run worker`. HTTP never runs agent steps; it only enqueues. */
import { DelayedError, UnrecoverableError, Worker, type Job } from "bullmq";
import { enqueueScheduled, SCHEDULE_QUEUE } from "../lib/automation/queue";
import { isTask } from "../lib/automation/schedule";
import { dueRuns, runScheduled } from "../lib/automation/service";
import { reportUsage } from "../lib/billing/report";
import { validateEnv } from "../lib/env";
import { advanceRun, failRun, sweepStrandedRuns } from "../lib/runtime/engine";
import { deliverDue } from "../lib/webhooks/service";
import { sweepApprovals } from "../lib/runtime/approvals";
import { enqueueRun, RUN_QUEUE } from "../lib/runtime/queue";
import { advanceGoal } from "../lib/goals/orchestrator";
import { RateLimitedError } from "../lib/agents/retry";
import { sweepApprovalLinks } from "../lib/approval-links";
import { sweepPosts } from "../lib/goals/release";
import { syncPostiz } from "../lib/goals/postiz-sync";
import { publishPost } from "../lib/goals/publisher";
import { enqueueAdvance, enqueuePublish, redisConnection, ORCH_QUEUE, PUBLISH_QUEUE } from "../lib/goals/queue";
import { captureError, pruneErrors } from "../lib/ops/errors";
import { startOps, stopOps } from "../lib/ops/start";
import { withRemoteTrace, withSpan } from "../lib/ops/trace";

interface JobData { clientId: string; goalId?: string; postId?: string; runId?: string; task?: string; slot?: string; trace?: Record<string, string> }

/** Runs a job inside the trace that enqueued it. */
const traced = (queue: string, fn: (job: Job<JobData>, token?: string) => Promise<unknown>) => (job: Job<JobData>, token?: string) =>
  withRemoteTrace(job.data.trace, () => withSpan(`process ${queue}`, {
    "messaging.system": "bullmq", "messaging.destination.name": queue, "messaging.message.id": job.id ?? "",
    "app.workspace_id": job.data.clientId, "app.attempt": job.attemptsMade + 1,
  }, () => fn(job, token)));

async function main() {
  await startOps("studio-worker");
  validateEnv(); // the worker sends, publishes and calls, so it needs the same settings as the web app
  const connection = redisConnection();

  const orch = new Worker<JobData>(
    ORCH_QUEUE,
    traced(ORCH_QUEUE, async (job) => {
      const { clientId, goalId } = job.data as { clientId: string; goalId: string };
      const next = await advanceGoal(clientId, goalId);
      switch (next.kind) {
        case "continue": return enqueueAdvance(clientId, goalId);
        case "schedule":
          for (const p of next.postIds) await enqueuePublish(clientId, p.id, p.at);
          return;
        case "monitor": return enqueueAdvance(clientId, goalId, { delayMs: next.delayMs });
        default: return;
      }
    }),
    { connection, concurrency: Number(process.env.WORKER_CONCURRENCY ?? 4) },
  );

  const pub = new Worker<JobData>(
    PUBLISH_QUEUE,
    traced(PUBLISH_QUEUE, async (job, token) => {
      const { clientId, postId } = job.data as { clientId: string; postId: string };
      const final = job.attemptsMade + 1 >= (job.opts.attempts ?? 1);
      let res: Awaited<ReturnType<typeof publishPost>>;
      try { res = await publishPost(clientId, postId, { final, onTime: true }); }
      catch (e) {
        if (!(e instanceof RateLimitedError)) throw e;
        await job.moveToDelayed(Date.now() + Math.max(5_000, e.retryAfterMs ?? 60_000), token); // does not use up an attempt
        throw new DelayedError();
      }
      // A goal that just moved to MONITORING needs an orchestrator tick.
      if (res === "published" || res === "failed") {
        const { withTenant } = await import("../lib/tenant");
        const g = await withTenant(clientId, async (db) => (await db.query<{ goal_id: string; status: string }>(
          `SELECT p.goal_id, g.status FROM campaign_posts p JOIN campaign_goals g ON g.id=p.goal_id WHERE p.id=$1`, [postId])).rows[0]);
        if (g?.status === "MONITORING") await enqueueAdvance(clientId, g.goal_id, { tag: "monitor" });
      }
    }),
    { connection, concurrency: Number(process.env.PUBLISH_CONCURRENCY ?? 2) },
  );

  // Generic agent runs: one job = one unit of work; the engine says what happens next.
  const runs = new Worker<JobData>(
    RUN_QUEUE,
    traced(RUN_QUEUE, async (job) => {
      const { clientId, runId } = job.data as { clientId: string; runId: string };
      const next = await advanceRun(clientId, runId);
      if (next.kind === "continue") return enqueueRun(clientId, runId);
      if (next.kind === "delay") return enqueueRun(clientId, runId, { delayMs: next.delayMs });
    }),
    { connection, concurrency: Number(process.env.RUN_CONCURRENCY ?? 4) },
  );
  // Scheduled work (lib/automation). Few at a time: a run can render video or write a dozen drafts.
  const schedules = new Worker<JobData>(
    SCHEDULE_QUEUE,
    traced(SCHEDULE_QUEUE, async (job) => {
      const { clientId, task, slot } = job.data;
      if (task && slot && isTask(task)) await runScheduled({ clientId, task, slot: new Date(slot) });
    }),
    { connection, concurrency: Number(process.env.SCHEDULE_CONCURRENCY ?? 2) },
  );
  const exhausted = (job: Job<JobData>, err: Error) => job.attemptsMade >= (job.opts.attempts ?? 1) || err instanceof UnrecoverableError;
  runs.on("failed", (job, err) => {
    // Only a job that has exhausted its retries fails the run; earlier attempts are retried by BullMQ.
    if (job && exhausted(job, err)) {
      const { clientId, runId } = job.data as { clientId: string; runId: string };
      failRun(clientId, runId, `worker error: ${err.message}`.slice(0, 300)).catch((e) => captureError(e, { source: "worker", location: "fail-run", clientId, extra: { run_id: runId } }));
    }
  });

  for (const w of [orch, pub, runs, schedules]) {
    w.on("failed", (job, err) => {
      console.error(`[worker:${w.name}] job ${job?.id} failed (attempt ${job?.attemptsMade}): ${err.message}`);
      // Retried attempts are expected noise; record the failure that nobody will retry.
      if (!job || exhausted(job, err)) {
        void captureError(err, { source: "worker", location: w.name, clientId: job?.data.clientId, extra: { job_id: job?.id, run_id: job?.data.runId, goal_id: job?.data.goalId, post_id: job?.data.postId, task: job?.data.task } });
      }
    });
    w.on("error", (err) => { console.error(`[worker:${w.name}] ${err.message}`); void captureError(err, { source: "worker", location: `${w.name} connection` }); });
  }

  /** A timer that never overlaps itself and whose failures are recorded. */
  const every = (name: string, ms: number, fn: () => Promise<string | void>) => {
    let busy = false;
    return setInterval(async () => {
      if (busy) return;
      busy = true;
      try { const note = await fn(); if (note) console.info(`[${name}] ${note}`); }
      catch (e) { console.error(`[${name}] error`, (e as Error).message); await captureError(e, { source: "scheduler", location: name }); }
      finally { busy = false; }
    }, ms);
  };
  const timers = [
    every("schedules", Number(process.env.SCHEDULE_INTERVAL_MS ?? 30_000), async () => {
      for (const r of await dueRuns()) await enqueueScheduled(r.clientId, r.task, r.slot);
    }),
    every("approvals", 60_000, async () => { await sweepApprovals(); }),
    every("approval-links", 60_000, async () => {
      const r = await sweepApprovalLinks();
      return r.reminded || r.told ? `reminded=${r.reminded} told=${r.told}` : undefined;
    }),
    every("posts", 10 * 60_000, async () => {
      const r = await sweepPosts();
      return r.requeued || r.closed ? `requeued=${r.requeued} closed=${r.closed}` : undefined;
    }),
    every("webhooks", Number(process.env.WEBHOOK_INTERVAL_MS ?? 10_000), async () => {
      const r = await deliverDue();
      return r.delivered || r.retried || r.failed ? `delivered=${r.delivered} retried=${r.retried} failed=${r.failed}` : undefined;
    }),
    // Push overage credits to Stripe every few minutes (idempotent; no-op without STRIPE_SECRET_KEY).
    every("billing", Number(process.env.BILLING_REPORT_INTERVAL_MS ?? 5 * 60_000), async () => {
      const r = await reportUsage();
      return r.sent || r.failed ? `usage report sent=${r.sent} failed=${r.failed}` : undefined;
    }),
    // What became of posts sent through Postiz, and their numbers.
    every("postiz", Number(process.env.POSTIZ_SYNC_MS ?? 20 * 60_000), () => syncPostiz()),
    every("error-retention", 60 * 60_000, async () => { await pruneErrors(); }),
    // Audit M5: re-enqueue runs whose worker died mid-step; fail the truly stuck.
    every("stranded-runs", Number(process.env.STRANDED_SWEEP_INTERVAL_MS ?? 60_000), async () => {
      const r = await sweepStrandedRuns();
      return r.requeued || r.failed ? `requeued=${r.requeued} failed=${r.failed}` : undefined;
    }),
  ];

  console.info("[worker] started");
  let stopping = false;
  const stop = async () => {
    if (stopping) return;
    stopping = true;
    timers.forEach(clearInterval);
    await Promise.all([orch.close(), pub.close(), runs.close(), schedules.close()]);
    await stopOps();
    process.exit(0);
  };
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);
}

main().catch(async (e) => {
  console.error("[worker] could not start", e);
  await captureError(e, { source: "worker", location: "startup" });
  await stopOps();
  process.exit(1);
});
