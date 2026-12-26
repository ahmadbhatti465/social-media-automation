import { Queue, type ConnectionOptions } from "bullmq";

import { injectTrace } from "../ops/trace";

export function redisConnection(): ConnectionOptions {
  const u = new URL(process.env.REDIS_URL || "redis://localhost:6379");
  return {
    host: u.hostname, port: Number(u.port || 6379),
    password: u.password ? decodeURIComponent(u.password) : undefined,
    username: u.username ? decodeURIComponent(u.username) : undefined,
    maxRetriesPerRequest: null,
  };
}

export const ORCH_QUEUE = "goal-orchestrator";
export const PUBLISH_QUEUE = "publish";

let orch: Queue | undefined;
let pub: Queue | undefined;
const orchQ = () => (orch ??= new Queue(ORCH_QUEUE, { connection: redisConnection(), defaultJobOptions: { removeOnComplete: true, removeOnFail: 500, attempts: 3, backoff: { type: "exponential", delay: 2000 } } }));
const pubQ = () => (pub ??= new Queue(PUBLISH_QUEUE, { connection: redisConnection(), defaultJobOptions: { removeOnComplete: true, removeOnFail: 500, attempts: 6, backoff: { type: "exponential", delay: 5000 } } }));

/** HTTP handlers call this and return 202; the worker does the long-running work. */
export async function enqueueAdvance(clientId: string, goalId: string, opts: { delayMs?: number; tag?: string } = {}) {
  if (process.env.QUEUE_DISABLED === "true") return; // tests drive the steps directly
  await orchQ().add("advance", { clientId, goalId, trace: opts.delayMs ? undefined : injectTrace() }, { delay: opts.delayMs ?? 0, jobId: `adv-${goalId}-${opts.tag ?? Date.now()}` });
}

export async function enqueuePublish(clientId: string, postId: string, at: Date) {
  if (process.env.QUEUE_DISABLED === "true") return;
  // Stable jobId = one publish job per post and time; replays are deduplicated by BullMQ and by the DB claim.
  await pubQ().add("publish", { clientId, postId }, { delay: Math.max(0, at.getTime() - Date.now()), jobId: `pub-${postId}-${at.getTime()}` });
}
