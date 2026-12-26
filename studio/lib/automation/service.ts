import { audit } from "../audit";
import { guardLegacySpend } from "../billing/legacy";
import { listCompetitors, runDaily } from "../competitors";
import { ideate, produce } from "../content";
import { one } from "../db";
import { callQueue, outreach, scoreLead, startCall } from "../leads";
import { callsUnavailable } from "../comms/accounts";
import { mayContact } from "../comms/gate";
import { captureError } from "../ops/errors";
import { reportRecipients, sendMonthlyReport, sendWeeklyReport } from "../reports";
import { lastMonth } from "../results";
import { sMany, tMany, tOne, tSql } from "../tenant";
import type { Client, Lead } from "../types";
import { isTask, nextRun, TASKS, tooLate, type TaskDef, type TaskName } from "./schedule";

interface Row { task: string; enabled: boolean; next_run_at: Date | null; last_run_at: Date | null; last_status: string; last_note: string }
export interface ScheduleView extends TaskDef { task: TaskName; enabled: boolean; nextRunAt: Date | null; lastRunAt: Date | null; lastStatus: string; lastNote: string; unavailable: string }

const unavailable = async (clientId: string, task: TaskName): Promise<string> => {
  if (task === "calls") return callsUnavailable(clientId);
  if (task === "plan") return (await tOne(clientId, `SELECT 1 FROM content_plans WHERE client_id=$1`, [clientId])) ? "" : "Make a monthly plan first.";
  return "";
};

export async function listSchedules(clientId: string): Promise<ScheduleView[]> {
  const rows = new Map((await tMany<Row & { client_id: string }>(clientId, `SELECT * FROM workspace_schedules WHERE client_id=$1`, [clientId])).map((r) => [r.task, r]));
  const why = new Map(await Promise.all((["calls", "plan"] as const).map(async (t) => [t as TaskName, await unavailable(clientId, t)] as const)));
  return (Object.keys(TASKS) as TaskName[]).map((task) => {
    const r = rows.get(task);
    return { ...TASKS[task], task, enabled: !!r?.enabled, nextRunAt: r?.enabled ? r.next_run_at : null, lastRunAt: r?.last_run_at ?? null, lastStatus: r?.last_status ?? "", lastNote: r?.last_note ?? "", unavailable: why.get(task) ?? "" };
  });
}

export async function setSchedule(client: Pick<Client, "id" | "timezone">, userId: string, task: string, on: boolean): Promise<void> {
  if (!isTask(task)) throw new Error("Unknown automation.");
  const why = on ? await unavailable(client.id, task) : "";
  if (why) throw new Error(why);
  await tSql(client.id,
    `INSERT INTO workspace_schedules (client_id, task, enabled, next_run_at) VALUES ($1,$2,$3,$4)
     ON CONFLICT (client_id, task) DO UPDATE SET enabled=$3, next_run_at=$4, updated_at=now()`,
    [client.id, task, on, on ? nextRun(task, client.timezone, new Date()) : null]);
  await audit({ clientId: client.id, actor: { type: "user", id: userId }, action: on ? "automation.on" : "automation.off", target: task });
}

/** After a time zone change: the scheduler works the next run out again. */
export const resetScheduleTimes = (clientId: string) =>
  tSql(clientId, `UPDATE workspace_schedules SET next_run_at=NULL, updated_at=now() WHERE client_id=$1 AND enabled`, [clientId]);

export interface DueRun { clientId: string; task: TaskName; slot: Date }

/** Runs that are due in any active workspace. Reading does not claim them; runScheduled() does. */
export async function dueRuns(now = new Date()): Promise<DueRun[]> {
  const rows = await sMany<{ client_id: string; task: string; next_run_at: Date | null; timezone: string }>(
    `SELECT s.client_id, s.task, s.next_run_at, c.timezone FROM workspace_schedules s JOIN clients c ON c.id = s.client_id
      WHERE s.enabled AND c.status='active' AND (s.next_run_at IS NULL OR s.next_run_at <= $1)
      ORDER BY s.next_run_at NULLS FIRST LIMIT 1000`, [now]);
  const due: DueRun[] = [];
  for (const r of rows) {
    if (!isTask(r.task)) continue; // a task that a later version removed
    if (r.next_run_at) { due.push({ clientId: r.client_id, task: r.task, slot: r.next_run_at }); continue; }
    try {
      await tSql(r.client_id, `UPDATE workspace_schedules SET next_run_at=$3 WHERE client_id=$1 AND task=$2 AND next_run_at IS NULL`, [r.client_id, r.task, nextRun(r.task, r.timezone, now)]);
    } catch (e) { // one workspace with a broken time zone must not stop the others
      await captureError(e, { source: "scheduler", location: "schedules", clientId: r.client_id, extra: { task: r.task } });
    }
  }
  return due;
}

/**
 * Runs one due task, at most once. Moving next_run_at on is the claim: a second
 * worker, or the same job offered again, finds the time already changed.
 */
export async function runScheduled(run: DueRun, now = new Date()): Promise<"stale" | "ok" | "skipped"> {
  const { clientId, task, slot } = run;
  const client = await one<Client>(`SELECT * FROM clients WHERE id=$1 AND status='active'`, [clientId]);
  if (!client) return "stale";
  const claimed = await tOne(clientId,
    `UPDATE workspace_schedules SET next_run_at=$4, last_run_at=$5, last_status='running', last_note='', updated_at=now()
      WHERE client_id=$1 AND task=$2 AND enabled AND next_run_at=$3 RETURNING task`,
    [clientId, task, slot, nextRun(task, client.timezone, now > slot ? now : slot), now]);
  if (!claimed) return "stale";

  const finish = (status: "ok" | "skipped" | "failed", note: string) =>
    tSql(clientId, `UPDATE workspace_schedules SET last_status=$3, last_note=$4, updated_at=now() WHERE client_id=$1 AND task=$2`, [clientId, task, status, note.slice(0, 300)]);

  if (tooLate(task, slot, now)) { await finish("skipped", "Missed its time, so it waits for the next one."); return "skipped"; }
  const why = await unavailable(clientId, task);
  if (why) { await finish("skipped", why); return "skipped"; }
  if (task !== "report" && task !== "monthly") { // the reports are emails about past work; everything else spends
    try { await guardLegacySpend(client); } catch (e) { await finish("skipped", (e as Error).message); return "skipped"; }
  }
  try {
    await finish("ok", await WORK[task](client, now));
    return "ok";
  } catch (e) {
    await finish("failed", (e as Error).message);
    throw e;
  }
}

/** One item that fails does not stop the rest; if all fail, the run failed. */
async function each<T>(items: T[], done: string, nothing: string, fn: (item: T) => Promise<unknown>): Promise<string> {
  let ok = 0;
  const errors: string[] = [];
  for (const item of items) {
    try { await fn(item); ok += 1; } catch (e) { errors.push((e as Error).message); }
  }
  if (!items.length) return nothing;
  if (!ok) throw new Error(errors[0]);
  return `${ok} ${done}${errors.length ? `, ${errors.length} failed: ${errors[0]}` : ""}`;
}

const WORK: Record<TaskName, (client: Client, now: Date) => Promise<string>> = {
  async competitors(client) {
    if (!(await listCompetitors(client.id)).some((c) => c.active)) return "No competitors to check. Add them under Competitors.";
    const r = await runDaily(client, { ideaCount: 3 });
    return `${r.sync.synced} checked, ${r.analysis.drafted_content_ids?.length ?? 0} ideas drafted${r.sync.errors.length ? `, ${r.sync.errors.length} failed: ${r.sync.errors[0]}` : ""}`;
  },
  ideas: async (client) => `${(await ideate(client, 5)).length} ideas drafted`,
  async scoring(client) {
    // Only leads without a score: scoring is charged, and an unchanged lead gets the same answer.
    const leads = await tMany<Lead>(client.id,
      `SELECT * FROM leads WHERE client_id=$1 AND status='new' AND dnc_at IS NULL AND score_reasons='[]'::jsonb ORDER BY created_at LIMIT 25`, [client.id]);
    return each(leads, "leads scored", "No new leads to score", (l) => scoreLead(client, l));
  },
  async produce(client) {
    const ideas = await tMany<{ id: string }>(client.id, `SELECT id FROM content_items WHERE client_id=$1 AND status='idea' ORDER BY created_at LIMIT 3`, [client.id]);
    return each(ideas, "posts produced", "No ideas waiting", (i) => produce(client, i.id));
  },
  async report(client) {
    const to = await reportRecipients(client.id);
    if (!to.length) throw new Error("No workspace owner to send the report to.");
    await sendWeeklyReport(client, to);
    return `Sent to ${to.length} ${to.length === 1 ? "person" : "people"}`;
  },
  async monthly(client, now) {
    const to = await reportRecipients(client.id);
    if (!to.length) throw new Error("No workspace owner to send the report to.");
    await sendMonthlyReport(client, to, lastMonth(client.timezone, now));
    return `Sent to ${to.length} ${to.length === 1 ? "person" : "people"}`;
  },
  plan: async (client, now) => (await import("../plans")).prepareDue(client, now), // imported late: plans.ts turns this task on
  async reactivation(client) {
    const leads = await tMany<Lead>(client.id,
      `SELECT * FROM leads WHERE client_id=$1 AND status='contacted' AND email<>'' AND dnc_at IS NULL AND last_contact_at < now() - interval '30 days'
        ORDER BY last_contact_at LIMIT 50`, [client.id]);
    const allowed: Lead[] = [];
    for (const l of leads) if (allowed.length < 10 && (await mayContact(client, l, "email")).ok) allowed.push(l);
    return each(allowed, "leads emailed", "No old leads to contact", (l) => outreach(client, l, "email"));
  },
  calls: async (client, now) => each(await callQueue(client, 2, now), "calls started", "Nobody to call right now", (l) => startCall(client, l, now)),
};
