import { Queue } from "bullmq";

import { ORCH_QUEUE, PUBLISH_QUEUE, redisConnection } from "../goals/queue";
import { SCHEDULE_QUEUE } from "../automation/queue";
import { RUN_QUEUE } from "../runtime/queue";
import { scrub } from "./scrub";

/** The queues an operator can see and control. Anything else is refused. */
export const QUEUES = [
  { name: RUN_QUEUE, label: "Agent runs", note: "One job advances one run by one step. Retrying only helps if the run is still open; a run marked failed stays failed." },
  { name: ORCH_QUEUE, label: "Campaign goals", note: "Moves campaign goals through research, drafting and monitoring." },
  { name: PUBLISH_QUEUE, label: "Publishing", note: "Publishes approved posts. A post is claimed in the database first, so a retry cannot publish it twice." },
  { name: SCHEDULE_QUEUE, label: "Automation", note: "Scheduled work per workspace. A run is never repeated; a failure is listed under Errors and on the workspace's Automation page." },
] as const;

const g = globalThis as { __opsQueues?: Map<string, Queue> };
const cache = (g.__opsQueues ??= new Map());

function queueFor(name: string): Queue {
  if (!QUEUES.some((q) => q.name === name)) throw new Error("Unknown queue.");
  let q = cache.get(name);
  if (!q) {
    q = new Queue(name, { connection: redisConnection() });
    q.on("error", () => undefined); // reported to the operator as "unreachable" by the timeout below
    cache.set(name, q);
  }
  return q;
}

/** The Redis client retries forever, so an outage would otherwise hang the page. */
async function within<T>(p: Promise<T>, ms = 4000): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  p.catch(() => undefined);
  try {
    return await Promise.race([p, new Promise<never>((_, no) => { timer = setTimeout(() => no(new Error("Redis did not answer in time.")), ms); })]);
  } finally { clearTimeout(timer); }
}

export interface FailedJob { id: string; reason: string; attempts: number; failedAt: string | null; clientId: string; target: string }
export interface QueueView {
  name: string; label: string; note: string; paused: boolean; workers: number | null; oldestWaitingMs: number | null;
  counts: { waiting: number; active: number; delayed: number; failed: number }; failed: FailedJob[];
}

async function view(def: (typeof QUEUES)[number]): Promise<QueueView> {
  const q = queueFor(def.name);
  const [counts, paused, workers, waiting, failed] = await Promise.all([
    q.getJobCounts("waiting", "prioritized", "active", "delayed", "failed"),
    q.isPaused(),
    q.getWorkersCount().catch(() => null), // some managed Redis plans forbid CLIENT LIST
    q.getWaiting(0, 0),
    q.getFailed(0, 14),
  ]);
  return {
    name: def.name, label: def.label, note: def.note, paused, workers,
    counts: { waiting: (counts.waiting ?? 0) + (counts.prioritized ?? 0), active: counts.active ?? 0, delayed: counts.delayed ?? 0, failed: counts.failed ?? 0 },
    oldestWaitingMs: waiting[0] ? Date.now() - (waiting[0].timestamp + (waiting[0].opts?.delay ?? 0)) : null,
    failed: failed.filter(Boolean).map((j) => ({
      id: String(j.id), reason: scrub(j.failedReason ?? "", 300), attempts: j.attemptsMade, failedAt: j.finishedOn ? new Date(j.finishedOn).toISOString() : null,
      clientId: String(j.data?.clientId ?? ""), target: String(j.data?.runId ?? j.data?.goalId ?? j.data?.postId ?? j.data?.task ?? ""),
    })),
  };
}

export type QueueOverview = { ok: true; queues: QueueView[] } | { ok: false; error: string };

export async function queueOverview(): Promise<QueueOverview> {
  try { return { ok: true, queues: await within(Promise.all(QUEUES.map(view))) }; }
  catch (e) { return { ok: false, error: scrub((e as Error).message, 200) }; }
}

export const setQueuePaused = (name: string, paused: boolean) => within(paused ? queueFor(name).pause() : queueFor(name).resume());

async function failedJob(name: string, id: string) {
  const job = await within(queueFor(name).getJob(id));
  if (!job || !(await within(job.isFailed()))) throw new Error("That job is no longer in the failed list.");
  return job;
}
export const retryJob = async (name: string, id: string) => { await within((await failedJob(name, id)).retry()); };
export const removeJob = async (name: string, id: string) => { await within((await failedJob(name, id)).remove()); };

export async function closeQueues(): Promise<void> {
  await Promise.allSettled([...cache.values()].map((q) => q.close()));
  cache.clear();
}
