import { weeklyReportAction } from "@/lib/actions";
import { requireUser } from "@/lib/auth";
import { money, num } from "@/lib/format";
import { analytics, resolveClient, weeklyReport } from "@/lib/queries";

import { Funnel } from "../components/funnel";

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
              Email this report
            </button>
          </form>
        </div>
      </div>

      <div className="grid grid-4" style={{ marginBottom: 16 }}>
        <Metric value={num(report.leads_total)} label="Leads · 7 days" sub={`${report.month_leads} this month`} delay="75" />
        <Metric
          value={report.median_first_contact_s ? `${Math.round(report.median_first_contact_s)}s` : "—"}
          label="Median first contact"
          sub="Target is under 60 seconds"
          delay="150"
        />
        <Metric
          value={num(report.appointments_booked)}
          label="Appointments · 7 days"
          sub={`${report.calls_booked} from calls`}
          delay="225"
        />
        <Metric
          value={money(report.cost_usd)}
          label="API spend · 7 days"
          sub={`${money(f?.cost_month ?? 0)} month to date`}
          delay="300"
        />
      </div>

      <div className="grid grid-2" style={{ alignItems: "start" }}>
        <div className="card reveal delay-375">
          <div className="card-head">
            <h2>Funnel · all time</h2>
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

        <div className="card reveal delay-450">
          <div className="card-head">
            <h2>Spend by pipeline</h2>
            <span className="badge">{money(f?.cost_month ?? 0)}</span>
          </div>
          <div className="card-pad">
            {stats.costs.length === 0 ? (
              <p className="small muted" style={{ margin: 0 }}>
                No costs recorded this month.
              </p>
            ) : (
              <table className="table">
                <thead>
                  <tr>
                    <th>Pipeline</th>
                    <th>Provider</th>
                    <th className="right">Units</th>
                    <th className="right">Cost</th>
                  </tr>
                </thead>
                <tbody>
                  {stats.costs.map((c) => (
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
              Cap {money(client.monthly_cost_cap_usd)} · {money(Math.max(0, client.monthly_cost_cap_usd - (f?.cost_month ?? 0)))}{" "}
              remaining
            </div>
          </div>
        </div>

        <div className="card reveal delay-525">
          <div className="card-head">
            <h2>Content</h2>
          </div>
          <div className="card-pad stack">
            <Row label="Total items" value={num(f?.content_total ?? 0)} />
            <Row label="Waiting approval" value={num(f?.content_pending ?? 0)} />
            <Row label="Published" value={num(f?.content_published ?? 0)} />
            <Row label="Listings launched" value={num(report.listings_launched)} />
            <Row label="Assets published · 7 days" value={num(report.assets_published)} />
          </div>
        </div>

        <div className="card reveal delay-600">
          <div className="card-head">
            <h2>Leads by source</h2>
          </div>
          <div className="card-pad stack">
            {report.leads_by_source.length === 0 ? (
              <p className="small muted" style={{ margin: 0 }}>
                No leads recorded yet.
              </p>
            ) : (
              report.leads_by_source.map((row) => (
                <div className="spread small" key={row.source}>
                  <span className="muted">{row.source}</span>
                  <b className="mono">{row.count}</b>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      <p className="tiny faint" style={{ marginTop: 20 }}>
        All totals come from the database — nothing is estimated or generated.
      </p>
    </>
  );
}

function Metric({
  value,
  label,
  sub,
  delay = "75",
}: {
  value: string;
  label: string;
  sub?: string;
  delay?: string;
}) {
  return (
    <div className={`card stat reveal delay-${delay}`}>
      <div className="stat-value">{value}</div>
      <div className="stat-label">{label}</div>
      {sub ? <div className="stat-sub">{sub}</div> : null}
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
