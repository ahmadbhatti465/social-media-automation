import { redirect } from "next/navigation";

import { requireUser } from "@/lib/auth";
import { toggleScheduleAction } from "@/lib/automation/actions";
import { listSchedules } from "@/lib/automation/service";
import { fmtDateTime } from "@/lib/format";
import { resolveClient } from "@/lib/queries";
import { can } from "@/lib/rbac";

export const dynamic = "force-dynamic";

const STATUS: Record<string, string> = { ok: "Done", skipped: "Skipped", failed: "Failed", running: "Running" };

export default async function AutomationPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const user = await requireUser();
  if (!can(user.role, "manage_agents")) redirect("/settings");
  const client = await resolveClient(user);
  const sp = await searchParams;
  const items = await listSchedules(client.id);
  return (
    <>
      <div className="page-head animate-in delay-75"><div><h1>Automation</h1>
        <p>Work that runs by itself, in {client.timezone.replace(/_/g, " ")} time. Everything is off until you turn it on. Posts still wait for your approval.</p></div></div>
      {sp.error ? <div className="notice notice-danger" role="alert">{sp.error}</div> : null}
      <section className="card">
        <ul className="stack card-pad">
          {items.map((s) => (
            <li key={s.task} className="row" style={{ justifyContent: "space-between", gap: 16, alignItems: "flex-start", flexWrap: "nowrap" }}>
              <div>
                <strong>{s.label}</strong> <span className="badge">{s.enabled ? "On" : "Off"}</span>
                <p className="tiny">{s.what} {s.when}.{s.contacts ? " This contacts people outside your workspace." : ""}</p>
                {s.unavailable ? <p className="tiny faint">{s.unavailable}</p> : null}
                {s.enabled ? <p className="tiny faint">Next: {s.nextRunAt ? fmtDateTime(s.nextRunAt, client.timezone) : "within a minute"}</p> : null}
                {s.lastRunAt ? <p className="tiny faint">Last: {fmtDateTime(s.lastRunAt, client.timezone)} · {STATUS[s.lastStatus] ?? ""}{s.lastNote ? ` · ${s.lastNote}` : ""}</p> : null}
              </div>
              <form action={toggleScheduleAction}>
                <input type="hidden" name="task" value={s.task} /><input type="hidden" name="enable" value={s.enabled ? "0" : "1"} />
                <button className={s.enabled ? "btn btn-ghost" : "btn"} type="submit" disabled={!s.enabled && !!s.unavailable} aria-label={`Turn ${s.enabled ? "off" : "on"} ${s.label}`}>{s.enabled ? "Turn off" : "Turn on"}</button>
              </form>
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}
