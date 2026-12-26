import Link from "next/link";

import { requireUser } from "@/lib/auth";
import { listSchedules } from "@/lib/automation/service";
import { fmtDate, titleCase } from "@/lib/format";
import { packFor } from "@/lib/industries";
import { prepareMonthAction } from "@/lib/plan-actions";
import { getPlan, LEAD_DAYS, monthGoals, monthShape, PLAN_PLATFORMS } from "@/lib/plans";
import { resolveClient } from "@/lib/queries";
import { can } from "@/lib/rbac";
import { monthName, shift, thisMonth } from "@/lib/results";
import { zonedTime } from "@/lib/time";
import { statusBadge } from "../command-center/status-badge";
import { PlanForm } from "./form";

export const dynamic = "force-dynamic";

export default async function PlanPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const user = await requireUser();
  const client = await resolveClient(user);
  const sp = await searchParams;
  const [plan, goals, tasks] = await Promise.all([getPlan(client.id), monthGoals(client.id), listSchedules(client.id)]);
  const task = tasks.find((t) => t.task === "plan"), auto = !!task?.enabled, now = new Date();
  const edit = can(user.role, "manage_agents") && !user.support;
  const cur = thisMonth(client.timezone, now), next = shift(cur, 1);
  const older = [...new Set(goals.map((g) => g.plan_month))].filter((k) => k < cur.key).slice(0, 6);
  const share = plan ? plan.platforms.map((p, i) => `${Math.floor(plan.posts_per_month / plan.platforms.length) + (i < plan.posts_per_month % plan.platforms.length ? 1 : 0)} on ${PLAN_PLATFORMS[p] ?? titleCase(p)}`).join(", ") : "";
  return (
    <>
      <div className="page-head animate-in delay-75"><div><h1>Monthly plan</h1>
        <p>The posts {client.name} gets every month. They are written {LEAD_DAYS} days early, and nothing goes out before it is approved unless Autopilot is on.</p></div></div>
      {sp.error ? <div className="notice notice-danger" role="alert">{sp.error}</div> : null}
      {sp.saved ? <div className="notice notice-ok" role="status">Plan saved.{auto ? "" : " It does not run by itself. Prepare each month with the button below."}</div> : null}
      {plan ? (
        <section className="card">
          <div className="card-head"><h3>{plan.posts_per_month} posts a month</h3><span className={`badge ${auto ? "badge-ok" : ""}`}>{auto ? "Runs by itself" : "Started by hand"}</span></div>
          <div className="card-pad stack">
            <p className="tiny">{share}.</p>
            {auto && task?.lastStatus === "skipped" && task.lastNote ? <p className="notice notice-warn">Last check: {task.lastNote}</p> : null}
            <ul className="stack">
              {[cur, next].map((m) => {
                const g = goals.find((x) => x.plan_month === m.key), shape = monthShape(plan, m, client.timezone, now);
                const live = g && g.status !== "FAILED";
                const due = zonedTime({ year: m.year, month: m.month, day: 1 - LEAD_DAYS, hour: 6 }, client.timezone);
                return (
                  <li key={m.key} className="row" style={{ justifyContent: "space-between", gap: 12 }}>
                    <span><strong>{monthName(m, client)}</strong>{" "}
                      {g ? <>{statusBadge(g.status)} <Link href={`/command-center/${g.id}`}>{g.posts} {g.posts === 1 ? "post" : "posts"}</Link>{g.pending ? <span className="tiny"> · {g.pending} to approve</span> : null}</>
                        : <span className="tiny faint">{"why" in shape ? shape.why : m.key < plan.first_month ? "Not part of this plan" : auto && due > now ? `Written on ${fmtDate(due, client)}` : "Not prepared yet"}</span>}</span>
                    {edit && !live && !("why" in shape) ? <form action={prepareMonthAction}><input type="hidden" name="month" value={m.key} /><button className="btn btn-sm" type="submit">{g ? "Write it again" : `Write ${shape.posts} posts now`}</button></form> : null}
                  </li>
                );
              })}
              {older.map((k) => { const g = goals.find((x) => x.plan_month === k)!; const [y, mo] = k.split("-").map(Number); return <li key={k} className="tiny"><Link href={`/command-center/${g.id}`}>{monthName({ year: y!, month: mo!, key: k }, client)}</Link> · {g.posts} posts</li>; })}
            </ul>
          </div>
        </section>
      ) : null}
      {edit ? (
        <section className="card section-top">
          <div className="card-head"><h3>{plan ? "Change the plan" : "Make the plan"}</h3></div>
          <PlanForm key={plan ? "edit" : "new"} plan={plan} auto={plan ? auto : true} example={packFor(client.industry).goalExample} thisMonth={monthName(cur, client)} nextMonth={monthName(next, client)}
            canStartNow={!("why" in monthShape(plan ?? { posts_per_month: 12 }, cur, client.timezone, now))} startNow={!!plan && plan.first_month <= cur.key} />
        </section>
      ) : !plan ? <p className="notice">There is no monthly plan yet. A workspace admin can make one.</p> : null}
    </>
  );
}
