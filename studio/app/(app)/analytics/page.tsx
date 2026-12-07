import { weeklyReportAction } from "@/lib/actions";
import { requireUser } from "@/lib/auth";
import { money, num } from "@/lib/format";
import { analytics, resolveClient, weeklyReport } from "@/lib/queries";

import { Funnel } from "../components/funnel";
import { Users, Clock, Phone, DollarSign, ChevronRight } from "../components/icons";

export const dynamic = "force-dynamic";

export default async function AnalyticsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const user = await requireUser();
  const client = await resolveClient(user);
  const sp = await searchParams;
  const [report, stats] = await Promise.all([
    weeklyReport(client.id),
    analytics(client.id),
  ]);

  const f = stats.funnel;

  return (
    <>
      <div className="page-head animate-in delay-75">
        <div>
          <h1>Analytics</h1>
          <p>Seven-day performance, this month's funnel, and what running it costs.</p>
        </div>
        <div className="actions">
          <form action={weeklyReportAction}>
            <input type="hidden" name="client_id" value={client.id} />
            <button className="btn btn-primary btn-ripple" type="submit">
              <Users size={14} style={{ verticalAlign: -1, marginRight: 6 }} />
              Email this report
              <ChevronRight size={14} style={{ verticalAlign: -1, marginLeft: 6 }} />
            </button>
          </form>
        </div>
      </div>

      <div className="grid grid-4 stagger" style={{ marginBottom: 22 }}>
        <Metric value={num(report.leads_total)} label="Leads · 7 days" sub={`${report.month_leads} this month`} icon={<Users size={20} />} delay="75" />
        <Metric
          value={report.median_first_contact_s ? `${Math.round(report.median_first_contact_s)}s` : "—"}
          label="Median first contact"
          sub="Target is under 60 seconds"
          icon={<Clock size={20} />}
          delay="150"
        />
        <Metric
          value={num(report.appointments_booked)}
          label="Appointments · 7 days"
          sub={`${report.calls_booked} from calls`}
          icon={<Phone size={20} />}
          delay="225"
        />
        <Metric
          value={money(report.cost_usd)}
          label="API spend · 7 days"
          sub={`${money(f?.cost_month ?? 0)} month to date`}
          icon={<DollarSign size={20} />}
          delay="300"
        />
      </div>

      <div className="grid grid-2" style={{ alignItems: "start" }}>
        <FunnelCard delay="375" f={f} />
        <SpendCard delay="450" f={f} costs={stats.costs} client={client} />
        <ContentCard delay="525" f={f} report={report} />
        <SourcesCard delay="600" report={report} />
      </div>

      <p className="tiny faint" style={{ marginTop: 20 }}>
        All totals come from the database — nothing is estimated or generated.
      </p>
    </>
  );
}

function Metric({ value, label, sub, icon, delay = "75" }: { value: string; label: string; sub?: string; icon: React.ReactNode; delay?: string }) {
  return (
    <div className={`card stat hover-lift reveal delay-${delay}`}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 8 }}>
        <div className="tiny faint" style={{ fontWeight: 600 }}>{label}</div>
        <div
          style={{
            width: 30, height: 30, borderRadius: 9,
            background: "var(--accent-soft)",
            display: "grid", placeItems: "center",
            color: "var(--accent-ink)", fontWeight: 800, fontSize: 13,
          }}
        >
          {icon}
        </div>
      </div>
      <div className="stat-value" data-target={isNaN(Number(value)) ? 0 : Number(value)}>
        {value}
      </div>
      {sub ? <div className="stat-sub">{sub}</div> : null}
    </div>
  );
}

function FunnelCard({ delay, f }: { delay: string; f: any }) {
  return (
    <div className={`card hover-lift reveal delay-${delay}`}>
      <div className="card-head">
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <Users size={16} />
          <h2>Funnel · all time</h2>
        </div>
        <span className="badge">{f?.leads ?? 0} leads</span>
      </div>
      <div className="card-pad">
        <Funnel
          rows={[
            ["Leads", f?.leads ?? 0],
            ["Qualified", f?.qualified ?? 0],
            ["Contacted", f?.contacted ?? 0],
            ["Booked", f?.booked ?? 0],
            ["Won", f?.won ?? 0],
          ]}
        />
        <hr className="hr" />
        <div className="small muted">
          Conversion: lead → appointment{" "}
          {f?.leads ? `${Math.round(((f.booked ?? 0) / f.leads) * 100)}%` : "—"} · appointment
          → won {f?.booked ? `${Math.round(((f.won ?? 0) / f.booked) * 100)}%` : "—"}
        </div>
      </div>
    </div>
  );
}

function SpendCard({ delay, f, costs, client }: { delay: string; f: any; costs: any[]; client: any }) {
  return (
    <div className={`card hover-lift reveal delay-${delay}`}>
      <div className="card-head">
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <DollarSign size={16} />
          <h2>Spend by pipeline</h2>
        </div>
        <span className="badge">{money(f?.cost_month ?? 0)}</span>
      </div>
      <div className="card-pad">
        {costs.length === 0 ? (
          <p className="small muted" style={{ margin: 0 }}>
            No costs recorded this month.
          </p>
        ) : (
          <table className="table" style={{ marginTop: 8 }}>
            <thead>
              <tr>
                <th style={{ width: "1px" }}>Pipeline</th>
                <th>Provider</th>
                <th className="right">Units</th>
                <th className="right">Cost</th>
              </tr>
            </thead>
            <tbody>
              {costs.map((c) => (
                <tr key={`${c.pipeline}-${c.provider}`}>
                  <td>{c.pipeline}</td>
                  <td className="small muted">{c.provider}</td>
                  <td className="right mono small">{c.units}</td>
                  <td className="right mono">{money(c.cost_usd)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <hr className="hr" />
        <div className="small muted">
          Cap {money(client.monthly_cost_cap_usd)} ·{" "}
          {money(Math.max(0, client.monthly_cost_cap_usd - (f?.cost_month ?? 0)))} remaining
        </div>
      </div>
    </div>
  );
}

function ContentCard({ delay, f, report }: { delay: string; f: any; report: any }) {
  return (
    <div className={`card hover-lift reveal delay-${delay}`}>
      <div className="card-head">
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <Users size={16} />
          <h2>Content</h2>
        </div>
      </div>
      <div className="card-pad stack">
        <Row label="Total items" value={num(f?.content_total ?? 0)} />
        <Row label="Waiting approval" value={num(f?.content_pending ?? 0)} />
        <Row label="Published" value={num(f?.content_published ?? 0)} />
        <Row label="Listings launched" value={num(report.listings_launched)} />
        <Row label="Assets published · 7 days" value={num(report.assets_published)} />
      </div>
    </div>
  );
}

function SourcesCard({ delay, report }: { delay: string; report: any }) {
  return (
    <div className={`card hover-lift reveal delay-${delay}`}>
      <div className="card-head">
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <Users size={16} />
          <h2>Leads by source</h2>
        </div>
      </div>
      <div className="card-pad stack">
        {report.leads_by_source.length === 0 ? (
          <p className="small muted" style={{ margin: 0 }}>
            No leads recorded yet.
          </p>
        ) : (
          report.leads_by_source.map((row: any) => (
            <div className="spread small" key={row.source} style={{ padding: "6px 0", borderBottom: "1px solid var(--border)" }}>
              <span className="muted">{row.source}</span>
              <b className="mono">{row.count}</b>
            </div>
          ))
        )}
      </div>
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="spread small">
      <span className="muted">{label}</span>
      <b className="mono">{value}</b>
    </div>
  );
}
