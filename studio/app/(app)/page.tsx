import Link from "next/link";

import { Funnel } from "./components/funnel";
import { StatCard } from "./components/stat-card";
import { requireUser } from "@/lib/auth";
import { attentionOf, type Problem } from "@/lib/clients";
import { timeOfDay } from "@/lib/time";
import { packFor } from "@/lib/industries";
import { fmtDateTime, usd, relative, titleCase } from "@/lib/format";
import type { Client } from "@/lib/types";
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
  Plus,
} from "./components/icons";

export const dynamic = "force-dynamic";

export default async function DashboardPage() {
  const user = await requireUser();
  const client = await resolveClient(user);

  const [pending, report, appointments, calls, hotLeads, recent, stats, attention] =
    await Promise.all([
      pendingApprovalCount(client.id),
      weeklyReport(client.id),
      listAppointments(client.id),
      listCalls(client.id, 5),
      listLeads(client.id, { status: "qualified", limit: 4 }),
      listContent(client.id, ["pending_approval", "draft"], 3),
      analytics(client.id),
      attentionOf(client),
    ]);

  const upcoming = appointments.filter((a) => new Date(a.slot_at) > new Date()).slice(0, 4);
  const { hasListings } = packFor(client.industry);
  const posts = attention ? attention.facts.to_send + attention.facts.with_client + attention.facts.changes : 0;
  const mtd = stats.funnel?.cost_month ?? 0;

  return (
    <>
      <div className="page-head animate-in delay-75">
        <div>
          <h1>Good {timeOfDay(new Date(), client.timezone)}, {user.name?.split(" ")[0] || "there"}</h1>
          <p>The system did this much this week. Here is what needs your attention.</p>
        </div>
        <div className="actions">
          <Link className="btn" href={hasListings ? "/listings/new" : "/command-center"}>
            <Plus size={14} />
            {hasListings ? "New listing" : "New campaign"}
          </Link>
          <Link className="btn btn-primary" href="/approvals">
            Review {pending ? `${pending} drafts` : "queue"}
            <ChevronRight size={14} />
          </Link>
        </div>
      </div>

      <div className="grid grid-4 stat-grid stagger section">
        <StatCard value={pending + posts} label="Waiting for approval" sub="Nothing publishes without you" icon={<Shield />} href={!pending && attention?.facts.open_goal ? `/command-center/${attention.facts.open_goal}` : "/approvals"} />
        <StatCard
          value={report.leads_total}
          label="New leads · 7 days"
          sub={report.median_first_contact_s ? `Median first contact ${Math.round(report.median_first_contact_s)}s` : "No contact data yet"}
          icon={<Users />}
          href="/leads"
        />
        <StatCard
          value={report.appointments_booked}
          label="Appointments · 7 days"
          sub={`${report.calls_booked} booked by the caller`}
          icon={<Calendar />}
          href="/calendar"
        />
        <StatCard value={usd(mtd, client)} label="AI spend · this month" sub={`Cap ${usd(client.monthly_cost_cap_usd, client)}`} icon={<DollarSign />} href="/analytics" />
      </div>

      <div className="grid grid-main">
        <div className="col stagger">
          <NeedsYouCard pending={pending} problems={attention?.problems ?? []} hotLeads={hotLeads} recent={recent} />
          <FunnelCard rows={[
            ["Leads", stats.funnel?.leads ?? 0],
            ["Qualified", stats.funnel?.qualified ?? 0],
            ["Contacted", stats.funnel?.contacted ?? 0],
            ["Booked", stats.funnel?.booked ?? 0],
            ["Won", stats.funnel?.won ?? 0],
          ]} />
        </div>
        <div className="col stagger">
          <UpcomingAppointmentsCard upcoming={upcoming} client={client} />
          <RecentCallsCard calls={calls} client={client} />
        </div>
      </div>
    </>
  );
}

function NeedsYouCard({ pending, problems, hotLeads, recent }: { pending: number; problems: Problem[]; hotLeads: any[]; recent: any[] }) {
  return (
    <section className="card">
      <div className="card-head">
        <div className="card-title">
          <AlertCircle size={16} />
          <h2>Needs you</h2>
        </div>
        <Link href="/approvals">
          Open queue →
        </Link>
      </div>
      <div className="card-pad list">
        {pending === 0 && hotLeads.length === 0 && problems.length === 0 ? (
          <p className="muted small">
            Nothing waiting. The system is working in the background.
          </p>
        ) : null}

        {problems.map((p) => (
          <Link key={p.text} href={p.href} className={`notice notice-${p.level} notice-line`}><AlertCircle size={14} /><div>{p.text}</div></Link>
        ))}

        {pending > 0 ? (
          <Link href="/approvals" className="notice notice-warn notice-line">
            <Shield size={14} />
            <div>
              <b>{pending}</b> content {pending === 1 ? "item is" : "items are"} in the approval queue.
            </div>
          </Link>
        ) : null}

        {recent.map((item) => (
          <Link key={item.id} href={`/approvals/${item.id}`} className="list-row">
            <span className="list-main">
              <b>{item.hook}</b>
              <span className="tiny faint">{titleCase(item.status)} · {titleCase(item.pillar)}</span>
            </span>
            <span className="badge">{item.type}</span>
          </Link>
        ))}

        {hotLeads.map((lead) => (
          <Link key={lead.id} href={`/leads/${lead.id}`} className="list-row">
            <span className="list-main">
              <b>{lead.contact_name}</b>
              <span className="tiny faint">{titleCase(lead.source)} · {lead.phone || lead.email}</span>
            </span>
            <span className="badge badge-accent">{lead.score}</span>
          </Link>
        ))}
      </div>
    </section>
  );
}

function UpcomingAppointmentsCard({ upcoming, client }: { upcoming: any[]; client: Client }) {
  return (
    <section className="card">
      <div className="card-head">
        <div className="card-title">
          <Calendar size={16} />
          <h2>Upcoming appointments</h2>
        </div>
        <Link href="/calendar">Calendar →</Link>
      </div>
      <div className="card-pad list">
        {upcoming.length === 0 ? (
          <p className="muted small">
            No appointments booked yet.
          </p>
        ) : (
          upcoming.map((a) => (
            <div key={a.id} className="list-row">
              <span className="list-main">
                <b>{a.contact_name || "Lead"}</b>
                <span className="tiny faint">{titleCase(a.type)}</span>
              </span>
              <span className="small muted">{fmtDateTime(a.slot_at, client)}</span>
            </div>
          ))
        )}
      </div>
    </section>
  );
}

function RecentCallsCard({ calls, client }: { calls: any[]; client: Client }) {
  return (
    <section className="card">
      <div className="card-head">
        <div className="card-title">
          <Phone size={16} />
          <h2>Recent calls</h2>
        </div>
        <Link href="/calls">All calls →</Link>
      </div>
      <div className="card-pad list">
        {calls.length === 0 ? (
          <p className="muted small">
            No calls yet.
          </p>
        ) : (
          calls.map((call) => (
            <div key={call.id} className="list-row">
              <span className="list-main">
                <b>{call.contact_name || "Lead"}</b>
                <span className="tiny faint">{call.duration_s}s · {relative(call.created_at, client)}</span>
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
    </section>
  );
}

function FunnelCard({ rows }: { rows: [string, number][] }) {
  return (
    <section className="card">
      <div className="card-head">
        <div className="card-title">
          <LayoutDashboard size={16} />
          <h2>This month</h2>
        </div>
        <Link href="/analytics">Full report →</Link>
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
    </section>
  );
}
