import Link from "next/link";

import { requireUser } from "@/lib/auth";
import { duration, usd, relative, titleCase, truncate } from "@/lib/format";
import { listCalls, resolveClient, weeklyReport } from "@/lib/queries";
import { Calendar, ChevronRight, DollarSign, Phone } from "../components/icons";
import { StatCard } from "../components/stat-card";
import { EmptyState } from "../components/empty-state";

export const dynamic = "force-dynamic";

export default async function CallsPage() {
  const user = await requireUser();
  const client = await resolveClient(user);
  const [calls, report] = await Promise.all([
    listCalls(client.id, 100),
    weeklyReport(client.id),
  ]);

  const booked = calls.filter((c) => c.outcome === "booked").length;
  const totalCost = calls.reduce((sum, c) => sum + Number(c.cost_usd || 0), 0);

  return (
    <>
      <div className="page-head animate-in delay-75">
        <div>
          <h1>Calls</h1>
          <p>
            Every call is disclosed as AI, capped at four minutes, and transferred
            on any buying signal.
          </p>
        </div>
      </div>

      <div className="grid grid-3 stagger section">
        <StatCard label="Calls this period" value={calls.length} icon={<Phone />} />
        <StatCard
          label="Booked"
          value={booked}
          sub={calls.length ? `${Math.round((booked / calls.length) * 100)}% booking rate` : "—"}
          icon={<Calendar />}
          tone="ok"
        />
        <StatCard label="Voice spend" value={usd(totalCost, client, 2)} sub={`${report.calls_total} calls · 7 days`} icon={<DollarSign />} />
      </div>

      <div className="card reveal delay-150">
        {calls.length === 0 ? (
          <EmptyState bare icon="calls" title="No calls yet">The caller only dials leads with a phone number, no DNC flag, and inside
              quiet hours. Start one from a lead page.</EmptyState>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Lead</th>
                  <th>Outcome</th>
                  <th>Duration</th>
                  <th>Summary</th>
                  <th className="right">Cost</th>
                  <th>When</th>
                  <th><span className="sr-only">Open</span></th>
                </tr>
              </thead>
              <tbody>
                {calls.map((call) => (
                  <tr key={call.id}>
                    <td>
                      <Link href={`/leads/${call.lead_id}`}>
                        {call.contact_name || "Lead"}
                      </Link>
                      <div className="tiny faint mono">{call.phone}</div>
                    </td>
                    <td>
                      <span
                        className={`badge ${
                          call.outcome === "booked"
                            ? "badge-ok"
                            : call.outcome === "not_interested"
                              ? "badge-danger"
                              : call.outcome
                                ? "badge-warn"
                                : ""
                        }`}
                      >
                        {titleCase(call.outcome || "in progress")}
                      </span>
                    </td>
                    <td className="mono small">{duration(call.duration_s)}</td>
                    <td className="small muted">{truncate(call.summary || "—", 90)}</td>
                    <td className="right mono small">{usd(call.cost_usd, client, 2)}</td>
                    <td className="small muted">{relative(call.created_at, client)}</td>
                    <td className="right">
                      <Link className="btn btn-icon btn-sm btn-ghost" href={`/leads/${call.lead_id}`} aria-label="Open lead">
                        <ChevronRight size={12} />
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </>
  );
}
