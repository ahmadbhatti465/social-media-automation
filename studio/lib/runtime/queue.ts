import { Queue } from "bullmq";
import { redisConnection } from "../goals/queue";
import { injectTrace } from "../ops/trace";

export const RUN_QUEUE = "agent-runs";
let q: Queue | undefined;
const queue = () => (q ??= new Queue(RUN_QUEUE, {
  connection: redisConnection(),
  defaultJobOptions: { removeOnComplete: true, removeOnFail: 500, attempts: 3, backoff: { type: "exponential", delay: 3000 } },
}));

/** HTTP handlers and the worker call this; one job advances a run by one unit of work. */
export async function enqueueRun(clientId: string, runId: string, opts: { delayMs?: number; tag?: string } = {}) {
  if (process.env.QUEUE_DISABLED === "true") return; // tests drive advanceRun() directly
  await queue().add("advance", { clientId, runId, trace: opts.delayMs ? undefined : injectTrace() }, { delay: opts.delayMs ?? 0, jobId: `run-${runId}-${opts.tag ?? Date.now()}` });
}
