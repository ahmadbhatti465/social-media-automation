/** Long-running agent worker: `npm run worker`. HTTP never runs agent steps; it only enqueues. */
import { Worker } from "bullmq";
import { reportUsage } from "../lib/billing/report";
import { advanceRun, failRun } from "../lib/runtime/engine";
import { deliverDue } from "../lib/webhooks/service";
import { sweepApprovals } from "../lib/runtime/approvals";
import { enqueueRun, RUN_QUEUE } from "../lib/runtime/queue";
import { advanceGoal } from "../lib/goals/orchestrator";
import { publishPost } from "../lib/goals/publisher";
import { enqueueAdvance, enqueuePublish, redisConnection, ORCH_QUEUE, PUBLISH_QUEUE } from "../lib/goals/queue";

const connection = redisConnection();

const orch = new Worker(
  ORCH_QUEUE,
  async (job) => {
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
  },
  { connection, concurrency: Number(process.env.WORKER_CONCURRENCY ?? 4) },
);

const pub = new Worker(
  PUBLISH_QUEUE,
  async (job) => {
    const { clientId, postId } = job.data as { clientId: string; postId: string };
    const final = job.attemptsMade + 1 >= (job.opts.attempts ?? 1);
    const res = await publishPost(clientId, postId, { final });
    // A goal that just moved to MONITORING needs an orchestrator tick.
    if (res === "published" || res === "failed") {
      const { withTenant } = await import("../lib/tenant");
      const g = await withTenant(clientId, async (db) => (await db.query<{ goal_id: string; status: string }>(
        `SELECT p.goal_id, g.status FROM campaign_posts p JOIN campaign_goals g ON g.id=p.goal_id WHERE p.id=$1`, [postId])).rows[0]);
      if (g?.status === "MONITORING") await enqueueAdvance(clientId, g.goal_id, { tag: "monitor" });
    }
  },
  { connection, concurrency: Number(process.env.PUBLISH_CONCURRENCY ?? 2) },
);

// Generic agent runs: one job = one unit of work; the engine says what happens next.
const runs = new Worker(
  RUN_QUEUE,
  async (job) => {
    const { clientId, runId } = job.data as { clientId: string; runId: string };
    const next = await advanceRun(clientId, runId);
    if (next.kind === "continue") return enqueueRun(clientId, runId);
    if (next.kind === "delay") return enqueueRun(clientId, runId, { delayMs: next.delayMs });
  },
  { connection, concurrency: Number(process.env.RUN_CONCURRENCY ?? 4) },
);
runs.on("failed", (job, err) => {
  // Only a job that has exhausted its retries fails the run; earlier attempts are retried by BullMQ.
  if (job && job.attemptsMade >= (job.opts.attempts ?? 1)) {
    const { clientId, runId } = job.data as { clientId: string; runId: string };
    failRun(clientId, runId, `worker error: ${err.message}`.slice(0, 300)).catch(() => undefined);
  }
});
const sweeper = setInterval(() => { sweepApprovals().catch((e) => console.error("[runtime] expire error", e.message)); }, 60_000);

const hooks = setInterval(() => { deliverDue().then((r) => { if (r.delivered || r.retried || r.failed) console.info(`[webhooks] delivered=${r.delivered} retried=${r.retried} failed=${r.failed}`); }).catch((e) => console.error("[webhooks] error", e.message)); }, Number(process.env.WEBHOOK_INTERVAL_MS ?? 10_000));

for (const w of [orch, pub, runs]) {
  w.on("failed", (job, err) => console.error(`[worker:${w.name}] job ${job?.id} failed (attempt ${job?.attemptsMade}): ${err.message}`));
  w.on("error", (err) => console.error(`[worker:${w.name}] ${err.message}`));
}
// Push overage credits to Stripe every few minutes (idempotent; no-op without STRIPE_SECRET_KEY).
const reporter = setInterval(() => {
  reportUsage().then((r) => { if (r.sent || r.failed) console.info(`[billing] usage report sent=${r.sent} failed=${r.failed}`); }).catch((e) => console.error("[billing] report error", e.message));
}, Number(process.env.BILLING_REPORT_INTERVAL_MS ?? 5 * 60_000));
console.info("[worker] started");
const stop = async () => { clearInterval(reporter); clearInterval(sweeper); clearInterval(hooks); await Promise.all([orch.close(), pub.close(), runs.close()]); process.exit(0); };
process.on("SIGTERM", stop);
process.on("SIGINT", stop);
