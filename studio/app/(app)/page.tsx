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
import {
  Shield,
  Users,
  Calendar,
  DollarSign,
  Phone,
  LayoutDashboard,
  ChevronRight,
  AlertCircle,
  Play,
} from "./components/icons";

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
              The system did this much this week. Here is what needs your attention.
            </p>
        </div>
        <div className="actions">
          <Link className="btn btn-ripple" href="/listings/new">
            <Plus size={14} style={{ verticalAlign: -1, marginRight: 6 }} />
            New listing
          </Link>
          <Link className="btn btn-primary btn-ripple" href="/approvals">
            Review {pending ? `${pending} drafts` : "queue"}
            <ChevronRight size={14} style={{ verticalAlign: -1, marginLeft: 6 }} />
          </Link>
        </div>
      </div>

      <div className="grid grid-4 stagger" style={{ marginBottom: 22 }}>
        <StatCard
          value={pending}
          label="Waiting for approval"
          sub="Nothing publishes without you"
          icon={<Shield size={20} />}
          delay="75"
        />
        <StatCard
          value={report.leads_total}
          label="New leads · 7 days"
          sub={report.median_first_contact_s ? `Median first contact ${Math.round(report.median_first_contact_s)}s` : "No contact data yet"}
          icon={<Users size={20} />}
          delay="150"
        />
        <StatCard
          value={report.appointments_booked}
          label="Appointments · 7 days"
          sub={`${report.calls_booked} booked by the caller`}
          icon={<Calendar size={20} />}
          delay="225"
        />
        <StatCard
          value={money(mtd)}
          label="API spend · this month"
          sub={`Cap ${money(client.monthly_cost_cap_usd)}`}
          icon={<DollarSign size={20} />}
          delay="300"
        />
      </div>

      <div className="grid grid-2" style={{ alignItems: "start" }}>
        <NeedsYouCard pending={pending} hotLeads={hotLeads} recent={recent} delay="375" />

        <div className="grid grid-2" style={{ gap: 18 }}>
          <UpcomingAppointmentsCard upcoming={upcoming} delay="450" />
          <RecentCallsCard calls={calls} delay="525" />
        </div>

        <FunnelCard delay="600" rows={[
          ["Leads", stats.funnel?.leads ?? 0],
          ["Qualified", stats.funnel?.qualified ?? 0],
          ["Contacted", stats.funnel?.contacted ?? 0],
          ["Booked", stats.funnel?.booked ?? 0],
          ["Won", stats.funnel?.won ?? 0],
        ]} />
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

function StatCard({ value, label, sub, icon, delay }: { value: React.ReactNode; label: string; sub?: string; icon: React.ReactNode; delay: string }) {
  return (
    <div className={`card stat hover-lift reveal delay-${delay}`}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 10 }}>
        <div className="tiny faint" style={{ fontWeight: 600 }}>{label}</div>
        <div
          style={{
            width: 32, height: 32, borderRadius: 10,
            background: "var(--accent-soft)",
            display: "grid", placeItems: "center",
            color: "var(--accent-ink)", fontWeight: 800, fontSize: 13,
          }}
        >
          {icon}
        </div>
      </div>
      <div className="stat-value" data-target={typeof value === "number" ? value : 0}>
        {value}
      </div>
      {sub ? <div className="stat-sub">{sub}</div> : null}
    </div>
  );
}

function Plus({
  className,
  style,
  size = 14,
}: {
  className?: string;
  style?: React.CSSProperties;
  size?: number;
}) {
  return (
    <svg className={className} style={style} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round">
      <line x1="12" y1="5" x2="12" y2="19" />
      <line x1="5" y1="12" x2="19" y2="12" />
    </svg>
  );
}

function NeedsYouCard({ pending, hotLeads, recent, delay }: { pending: number; hotLeads: any[]; recent: any[]; delay: string }) {
  return (
    <div className={`card hover-lift reveal delay-${delay}`}>
      <div className="card-head">
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <AlertCircle size={16} style={{ color: "var(--warn)" }} />
          <h2>Needs you</h2>
        </div>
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
          <Link href="/approvals" className="notice notice-warn" style={{ display: "flex", alignItems: "center", gap: 8, padding: 10 }}>
            <Shield size={14} style={{ verticalAlign: -1 }} />
            <div>
              <b>{pending}</b> content {pending === 1 ? "item is" : "items are"} in the approval queue.
            </div>
          </Link>
        ) : null}

        {recent.map((item) => (
          <Link key={item.id} href={`/approvals/${item.id}`} className="spread" style={{ padding: "10px 0", borderBottom: "1px solid var(--border)" }}>
            <span style={{ display: "flex", flexDirection: "column", gap: 2 }}>
              <b>{item.hook}</b>
              <span className="tiny faint">{titleCase(item.status)} · {titleCase(item.pillar)}</span>
            </span>
            <span className="badge">{item.type}</span>
          </Link>
        ))}

        {hotLeads.map((lead) => (
          <Link key={lead.id} href={`/leads/${lead.id}`} className="spread" style={{ padding: "10px 0", borderBottom: "1px solid var(--border)" }}>
            <span style={{ display: "flex", flexDirection: "column", gap: 2 }}>
              <b>{lead.contact_name}</b>
              <span className="tiny faint">{titleCase(lead.source)} · {lead.phone || lead.email}</span>
            </span>
            <span className="badge badge-accent">{lead.score}</span>
          </Link>
        ))}
      </div>
    </div>
  );
}

function UpcomingAppointmentsCard({ upcoming, delay }: { upcoming: any[]; delay: string }) {
  return (
    <div className={`card hover-lift reveal delay-${delay}`}>
      <div className="card-head">
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <Calendar size={16} />
          <h2>Upcoming appointments</h2>
        </div>
        <Link className="small muted" href="/calendar">Calendar →</Link>
      </div>
      <div className="card-pad stack">
        {upcoming.length === 0 ? (
          <p className="muted small" style={{ margin: 0 }}>
            No appointments booked yet.
          </p>
        ) : (
          upcoming.map((a) => (
            <div key={a.id} className="spread" style={{ padding: "8px 0", borderBottom: "1px solid var(--border)" }}>
              <span style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                <b>{a.contact_name || "Lead"}</b>
                <span className="tiny faint">{titleCase(a.type)}</span>
              </span>
              <span className="small muted">{fmtDateTime(a.slot_at)}</span>
            </div>
          ))
        )}
      </div>
    </div>
  );
}

function RecentCallsCard({ calls, delay }: { calls: any[]; delay: string }) {
  return (
    <div className={`card hover-lift reveal delay-${delay}`}>
      <div className="card-head">
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <Phone size={16} />
          <h2>Recent calls</h2>
        </div>
        <Link className="small muted" href="/calls">All calls →</Link>
      </div>
      <div className="card-pad stack">
        {calls.length === 0 ? (
          <p className="muted small" style={{ margin: 0 }}>
            No calls yet. The caller runs 8am–8pm local time.
          </p>
        ) : (
          calls.map((call) => (
            <div key={call.id} className="spread" style={{ padding: "8px 0", borderBottom: "1px solid var(--border)" }}>
              <span style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                <b>{call.contact_name || "Lead"}</b>
                <span className="tiny faint">{call.duration_s}s · {relative(call.created_at)}</span>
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
  );
}

function FunnelCard({ delay, rows }: { delay: string; rows: [string, number][] }) {
  return (
    <div className={`card hover-lift reveal delay-${delay}`}>
      <div className="card-head">
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <LayoutDashboard size={16} />
          <h2>This month</h2>
        </div>
        <Link className="small muted" href="/analytics">Full report →</Link>
      </div>
      <div className="card-pad">
        <Funnel rows={rows} />
        <hr className="hr" />
        <div className="small muted">
          Conversion: lead → appointment{" "}
          {rows[0][1] ? `${Math.round(((rows[3][1] ?? 0) / rows[0][1]) * 100)}%` : "—"} · appointment
          → won {rows[3][1] ? `${Math.round(((rows[4][1] ?? 0) / rows[3][1]) * 100)}%` : "—"}
        </div>
      </div>
    </div>
  );
}
