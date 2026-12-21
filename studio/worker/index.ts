/** Long-running agent worker: `npm run worker`. HTTP never runs agent steps; it only enqueues. */
import { Worker } from "bullmq";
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

for (const w of [orch, pub]) {
  w.on("failed", (job, err) => console.error(`[worker:${w.name}] job ${job?.id} failed (attempt ${job?.attemptsMade}): ${err.message}`));
  w.on("error", (err) => console.error(`[worker:${w.name}] ${err.message}`));
}
console.info("[worker] started");
const stop = async () => { await Promise.all([orch.close(), pub.close()]); process.exit(0); };
process.on("SIGTERM", stop);
process.on("SIGINT", stop);
