import Link from "next/link";

import { Funnel } from "./components/funnel";
import { requireUser } from "@/lib/auth";
import { fmtDateTime, money, relative, titleCase } from "@/lib/format";
import {
  analytics,
  listAppointments,
  listCalls,
  listContent,
  listLeads,
  pendingApprovalCount,
  resolveClient,
  weeklyReport,
} from "@/lib/queries";

export const dynamic = "force-dynamic";

export default async function DashboardPage() {
  const user = await requireUser();
  const client = await resolveClient(user);

  const [pending, report, appointments, calls, hotLeads, recent, stats] =
    await Promise.all([
      pendingApprovalCount(client.id),
      weeklyReport(client.id),
      listAppointments(client.id),
      listCalls(client.id, 5),
      listLeads(client.id, { status: "qualified", limit: 4 }),
      listContent(client.id, ["pending_approval", "draft"], 3),
      analytics(client.id),
    ]);

  const upcoming = appointments.filter((a) => new Date(a.slot_at) > new Date()).slice(0, 4);
  const mtd = stats.funnel?.cost_month ?? 0;

  return (
    <>
      <div className="page-head animate-in delay-75">
        <div>
          <h1>Good {timeOfDay()}, {user.name?.split(" ")[0] || "there"}</h1>
          <p>
            What the system did this week — and what needs you.
          </p>
        </div>
        <div className="actions">
          <Link className="btn btn-ripple" href="/listings/new">
            New listing
          </Link>
          <Link className="btn btn-primary btn-ripple" href="/approvals">
            Review {pending ? `${pending} drafts` : "queue"}
          </Link>
        </div>
      </div>

      <div className="grid grid-4" style={{ marginBottom: 16 }}>
        <div className="card stat reveal delay-75">
          <div className="stat-value">{pending}</div>
          <div className="stat-label">Waiting for approval</div>
          <div className="stat-sub">Nothing publishes without you</div>
        </div>
        <div className="card stat reveal delay-150">
          <div className="stat-value">{report.leads_total}</div>
          <div className="stat-label">New leads · 7 days</div>
          <div className="stat-sub">
            {report.median_first_contact_s
              ? `Median first contact ${Math.round(report.median_first_contact_s)}s`
              : "No contact data yet"}
          </div>
        </div>
        <div className="card stat reveal delay-225">
          <div className="stat-value">{report.appointments_booked}</div>
          <div className="stat-label">Appointments · 7 days</div>
          <div className="stat-sub">
            {report.calls_booked} booked by the caller
          </div>
        </div>
        <div className="card stat reveal delay-300">
          <div className="stat-value">{money(mtd)}</div>
          <div className="stat-label">API spend · this month</div>
          <div className="stat-sub">Cap {money(client.monthly_cost_cap_usd)}</div>
        </div>
      </div>

      <div className="grid grid-2" style={{ alignItems: "start" }}>
        <div className="card reveal delay-375">
          <div className="card-head">
            <h2>Needs you</h2>
            <Link className="small muted" href="/approvals">
              Open queue →
            </Link>
          </div>
          <div className="card-pad stack">
            {pending === 0 && hotLeads.length === 0 ? (
              <p className="muted small" style={{ margin: 0 }}>
                Nothing waiting. The system is working in the background.
              </p>
            ) : null}

            {pending > 0 ? (
              <Link href="/approvals" className="notice notice-warn">
                <b>{pending}</b> content {pending === 1 ? "item is" : "items are"} in the
                approval queue.
              </Link>
            ) : null}

            {recent.map((item) => (
              <Link key={item.id} href={`/approvals/${item.id}`} className="spread">
                <span>
                  <b>{item.hook}</b>
                  <span className="tiny faint" style={{ display: "block" }}>
                    {titleCase(item.status)} · {titleCase(item.pillar)}
                  </span>
                </span>
                <span className="badge">{item.type}</span>
              </Link>
            ))}

            {hotLeads.map((lead) => (
              <Link key={lead.id} href={`/leads/${lead.id}`} className="spread">
                <span>
                  <b>{lead.contact_name}</b>
                  <span className="tiny faint" style={{ display: "block" }}>
                    {titleCase(lead.source)} · {lead.phone || lead.email}
                  </span>
                </span>
                <span className="badge badge-accent">{lead.score}</span>
              </Link>
            ))}
          </div>
        </div>

        <div className="card reveal delay-450">
          <div className="card-head">
            <h2>Upcoming appointments</h2>
            <Link className="small muted" href="/calendar">
              Calendar →
            </Link>
          </div>
          <div className="card-pad stack">
            {upcoming.length === 0 ? (
              <p className="muted small" style={{ margin: 0 }}>
                No appointments booked yet.
              </p>
            ) : (
              upcoming.map((a) => (
                <div key={a.id} className="spread">
                  <span>
                    <b>{a.contact_name || "Lead"}</b>
                    <span className="tiny faint" style={{ display: "block" }}>
                      {titleCase(a.type)}
                    </span>
                  </span>
                  <span className="small muted">{fmtDateTime(a.slot_at)}</span>
                </div>
              ))
            )}
          </div>
        </div>

        <div className="card reveal delay-525">
          <div className="card-head">
            <h2>Recent calls</h2>
            <Link className="small muted" href="/calls">
              All calls →
            </Link>
          </div>
          <div className="card-pad stack">
            {calls.length === 0 ? (
              <p className="muted small" style={{ margin: 0 }}>
                No calls yet. The caller runs 8am–8pm local time.
              </p>
            ) : (
              calls.map((call) => (
                <div key={call.id} className="spread">
                  <span>
                    <b>{call.contact_name || "Lead"}</b>
                    <span className="tiny faint" style={{ display: "block" }}>
                      {call.duration_s}s · {relative(call.created_at)}
                    </span>
                  </span>
                  <span
                    className={`badge ${
                      call.outcome === "booked"
                        ? "badge-ok"
                        : call.outcome
                          ? "badge-warn"
                          : ""
                    }`}
                  >
                    {call.outcome || "in progress"}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>

        <div className="card reveal delay-600">
          <div className="card-head">
            <h2>This month</h2>
            <Link className="small muted" href="/analytics">
              Full report →
            </Link>
          </div>
          <div className="card-pad">
            <Funnel
              rows={[
                ["Leads", stats.funnel?.leads ?? 0],
                ["Qualified", stats.funnel?.qualified ?? 0],
                ["Contacted", stats.funnel?.contacted ?? 0],
                ["Booked", stats.funnel?.booked ?? 0],
                ["Won", stats.funnel?.won ?? 0],
              ]}
            />
          </div>
        </div>
      </div>
    </>
  );
}

function timeOfDay() {
  const h = new Date().getHours();
  if (h < 12) return "morning";
  if (h < 18) return "afternoon";
  return "evening";
}
