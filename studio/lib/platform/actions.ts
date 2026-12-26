"use server";

import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";

import { supportCookieOptions } from "../auth";
import { setErrorStatus } from "../ops/errors";
import { removeJob, retryJob, setQueuePaused } from "../ops/queues";
import { recordPlatform, requeueRun, setWorkspaceSuspended, startSupportSession } from "./admin";
import { assignChannel, removeChannel } from "./channels";
import { requireOperator } from "./guard";
import { SUPPORT_COOKIE } from "./support";

const str = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();

/** Runs the work, then returns to `back` with either a confirmation or a readable error. */
async function run(back: string, done: string, fn: () => Promise<void>): Promise<never> {
  let q = `done=${encodeURIComponent(done)}`;
  try { await fn(); } catch (e) { q = `error=${encodeURIComponent((e as Error).message.slice(0, 200))}`; }
  revalidatePath(back);
  redirect(`${back}?${q}`);
}

export async function resolveErrorAction(fd: FormData): Promise<void> {
  const op = await requireOperator();
  const fp = str(fd, "fingerprint"), status = str(fd, "status") === "open" ? "open" : "resolved";
  await run("/admin/errors", status === "resolved" ? "Marked resolved. It reopens if it happens again." : "Reopened.", async () => {
    await recordPlatform(op, `error.${status}`, { target: fp });
    await setErrorStatus(fp, status);
  });
}

export async function queuePauseAction(fd: FormData): Promise<void> {
  const op = await requireOperator("admin");
  const queue = str(fd, "queue"), pause = str(fd, "pause") === "1";
  await run("/admin/queues", pause ? "Queue paused for every customer." : "Queue resumed.", async () => {
    await recordPlatform(op, pause ? "queue.pause" : "queue.resume", { target: queue });
    await setQueuePaused(queue, pause);
  });
}

export async function queueJobAction(fd: FormData): Promise<void> {
  const op = await requireOperator("admin");
  const queue = str(fd, "queue"), id = str(fd, "job"), remove = str(fd, "op") === "remove";
  await run("/admin/queues", remove ? "Job removed." : "Job put back on the queue.", async () => {
    await recordPlatform(op, remove ? "job.remove" : "job.retry", { target: `${queue}/${id}` });
    await (remove ? removeJob : retryJob)(queue, id);
  });
}

export async function suspendAction(fd: FormData): Promise<void> {
  const op = await requireOperator("admin");
  const id = str(fd, "client_id"), suspend = str(fd, "suspend") === "1";
  await run(`/admin/workspaces/${encodeURIComponent(id)}`, suspend ? "Workspace suspended." : "Workspace reactivated.", () => setWorkspaceSuspended(op, id, suspend, str(fd, "reason")));
}

export async function assignChannelAction(fd: FormData): Promise<void> {
  const op = await requireOperator("admin");
  const id = str(fd, "client_id");
  await run(`/admin/workspaces/${encodeURIComponent(id)}`, "Channel connected. Posts for this workspace now go there.", async () => { await assignChannel(op, id, str(fd, "channel")); });
}

export async function removeChannelAction(fd: FormData): Promise<void> {
  const op = await requireOperator("admin");
  const id = str(fd, "client_id");
  await run(`/admin/workspaces/${encodeURIComponent(id)}`, "Channel removed.", () => removeChannel(op, id, str(fd, "platform")));
}

export async function requeueRunAction(fd: FormData): Promise<void> {
  const op = await requireOperator("admin");
  const id = str(fd, "client_id");
  await run(`/admin/workspaces/${encodeURIComponent(id)}`, "Run put back on the queue.", () => requeueRun(op, id, str(fd, "run_id")));
}

export async function startSupportAction(fd: FormData): Promise<void> {
  const op = await requireOperator();
  const id = str(fd, "client_id");
  let session = "";
  try { session = await startSupportSession(op, id, str(fd, "reason")); }
  catch (e) { redirect(`/admin/workspaces/${encodeURIComponent(id)}?error=${encodeURIComponent((e as Error).message)}`); }
  (await cookies()).set(SUPPORT_COOKIE, session, supportCookieOptions());
  redirect("/agents");
}
