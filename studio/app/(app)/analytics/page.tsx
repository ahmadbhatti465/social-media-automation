import { weeklyReportAction } from "@/lib/actions";
import { requireUser } from "@/lib/auth";
import { packFor } from "@/lib/industries";
import { usd, num } from "@/lib/format";
import { analytics, resolveClient, weeklyReport } from "@/lib/queries";

import { Funnel } from "../components/funnel";
import { BarChart, Clock, DollarSign, FileText, Mail, Phone, Users } from "../components/icons";
import { StatCard } from "../components/stat-card";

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
          <p>Seven-day performance, this month&apos;s funnel, and what running it costs.</p>
        </div>
        <div className="actions">
          <form action={weeklyReportAction}>
            <input type="hidden" name="client_id" value={client.id} />
            <button className="btn btn-primary" type="submit">
              <Mail size={14} />
              Email this report
            </button>
          </form>
        </div>
      </div>

      <div className="grid grid-4 stat-grid stagger section">
        <StatCard value={report.leads_total} label="Leads · 7 days" sub={`${report.month_leads} this month`} icon={<Users />} />
        <StatCard
          value={report.median_first_contact_s ? `${Math.round(report.median_first_contact_s)}s` : "—"}
          label="Median first contact"
          sub="Target is under 60 seconds"
          icon={<Clock />}
        />
        <StatCard value={report.appointments_booked} label="Appointments · 7 days" sub={`${report.calls_booked} from calls`} icon={<Phone />} />
        <StatCard value={usd(report.cost_usd, client)} label="API spend · 7 days" sub={`${usd(f?.cost_month ?? 0, client)} month to date`} icon={<DollarSign />} />
      </div>

      <div className="grid grid-2 stagger" style={{ alignItems: "start" }}>
        <FunnelCard f={f} />
        <SpendCard f={f} costs={stats.costs} client={client} />
        <ContentCard f={f} report={report} client={client} />
        <SourcesCard report={report} />
      </div>

      <p className="tiny faint" style={{ marginTop: 20 }}>
        All totals come from the database. Nothing is estimated or generated.
      </p>
    </>
  );
}

function FunnelCard({ f }: { f: any }) {
  return (
    <section className="card">
      <div className="card-head">
        <div className="card-title">
          <BarChart size={16} />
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
    </section>
  );
}

function SpendCard({ f, costs, client }: { f: any; costs: any[]; client: any }) {
  return (
    <section className="card">
      <div className="card-head">
        <div className="card-title">
          <DollarSign size={16} />
          <h2>Spend by pipeline</h2>
        </div>
        <span className="badge">{usd(f?.cost_month ?? 0, client)}</span>
      </div>
      <div className="card-pad">
        {costs.length === 0 ? (
          <p className="small muted">
            No costs recorded this month.
          </p>
        ) : (
          <div className="table-wrap"><table className="table compact">
            <thead>
              <tr>
                <th>Pipeline</th>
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
                  <td className="right mono">{usd(c.cost_usd, client)}</td>
                </tr>
              ))}
            </tbody>
          </table></div>
        )}
        <hr className="hr" />
        <div className="small muted">
          Cap {usd(client.monthly_cost_cap_usd, client)} ·{" "}
          {usd(Math.max(0, client.monthly_cost_cap_usd - (f?.cost_month ?? 0)), client)} remaining
        </div>
      </div>
    </section>
  );
}

function ContentCard({ f, report, client }: { f: any; report: any; client: any }) {
  return (
    <section className="card">
      <div className="card-head">
        <div className="card-title">
          <FileText size={16} />
          <h2>Content</h2>
        </div>
      </div>
      <div className="card-pad list">
        <Row label="Total items" value={num(f?.content_total ?? 0)} />
        <Row label="Waiting approval" value={num(f?.content_pending ?? 0)} />
        <Row label="Published" value={num(f?.content_published ?? 0)} />
        {packFor(client.industry).hasListings ? <Row label="Listings launched" value={num(report.listings_launched)} /> : null}
        <Row label="Assets published · 7 days" value={num(report.assets_published)} />
      </div>
    </section>
  );
}

function SourcesCard({ report }: { report: any }) {
  return (
    <section className="card">
      <div className="card-head">
        <div className="card-title">
          <Users size={16} />
          <h2>Leads by source</h2>
        </div>
      </div>
      <div className="card-pad list">
        {report.leads_by_source.length === 0 ? (
          <p className="small muted">
            No leads recorded yet.
          </p>
        ) : (
          report.leads_by_source.map((row: any) => (
            <div className="list-row small" key={row.source}>
              <span className="muted">{row.source}</span>
              <b className="mono">{row.count}</b>
            </div>
          ))
        )}
      </div>
    </section>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="list-row small">
      <span className="muted">{label}</span>
      <b className="mono">{value}</b>
    </div>
  );
}
