import { Queue } from "bullmq";

import { redisConnection } from "../goals/queue";
import type { TaskName } from "./schedule";

export const SCHEDULE_QUEUE = "schedules";
let q: Queue | undefined;
// One attempt: the run is claimed in the database first, so a second attempt would find nothing
// to do. A failed job must not linger either, because its id would block the same run being offered again.
const queue = () => (q ??= new Queue(SCHEDULE_QUEUE, { connection: redisConnection(), defaultJobOptions: { attempts: 1, removeOnComplete: true, removeOnFail: true } }));

/** Offering the same run again is a no-op while it waits, and is refused by the database claim afterwards. */
export async function enqueueScheduled(clientId: string, task: TaskName, slot: Date): Promise<void> {
  await queue().add("run", { clientId, task, slot: slot.toISOString() }, { jobId: `sch-${clientId}-${task}-${slot.getTime()}` });
}
