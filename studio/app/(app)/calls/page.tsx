import Link from "next/link";

import { requireUser } from "@/lib/auth";
import { duration, money, relative, titleCase, truncate } from "@/lib/format";
import { listCalls, resolveClient, weeklyReport } from "@/lib/queries";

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

      <div className="grid grid-3" style={{ marginBottom: 16 }}>
        <div className="card stat reveal delay-75">
          <div className="stat-value">{calls.length}</div>
          <div className="stat-label">Calls this period</div>
        </div>
        <div className="card stat reveal delay-150">
          <div className="stat-value">{booked}</div>
          <div className="stat-label">Booked</div>
          <div className="stat-sub">
            {calls.length ? `${Math.round((booked / calls.length) * 100)}% booking rate` : "—"}
          </div>
        </div>
        <div className="card stat reveal delay-225">
          <div className="stat-value">{money(totalCost)}</div>
          <div className="stat-label">Voice spend</div>
          <div className="stat-sub">{report.calls_total} calls · 7 days</div>
        </div>
      </div>

      <div className="card reveal delay-300">
        {calls.length === 0 ? (
          <div className="empty animate-in delay-375">
            <h3>No calls yet</h3>
            <p>
              The caller only dials leads with a phone number, no DNC flag, and inside
              quiet hours. Start one from a lead page.
            </p>
          </div>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>Lead</th>
                <th>Outcome</th>
                <th>Duration</th>
                <th>Summary</th>
                <th>Cost</th>
                <th>When</th>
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
                  <td className="mono small">{money(call.cost_usd)}</td>
                  <td className="small muted">{relative(call.created_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}
