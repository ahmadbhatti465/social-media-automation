import Link from "next/link";

import { requireUser } from "@/lib/auth";
import { duration, money, relative, titleCase, truncate } from "@/lib/format";
import { listCalls, resolveClient, weeklyReport } from "@/lib/queries";
import { Phone, DollarSign, ChevronRight } from "../components/icons";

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

      <div className="grid grid-3 stagger" style={{ marginBottom: 22 }}>
        <div className="card stat hover-lift reveal delay-75">
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 8 }}>
            <div className="tiny faint" style={{ fontWeight: 600 }}>Calls this period</div>
            <div style={{ width: 30, height: 30, borderRadius: 9, background: "var(--accent-soft)", display: "grid", placeItems: "center", color: "var(--accent-ink)", fontWeight: 800, fontSize: 12 }}>
              <Phone size={14} />
            </div>
          </div>
          <div className="stat-value">{calls.length}</div>
        </div>
        <div className="card stat hover-lift reveal delay-150">
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 8 }}>
            <div className="tiny faint" style={{ fontWeight: 600 }}>Booked</div>
            <div style={{ width: 30, height: 30, borderRadius: 9, background: "var(--ok-soft)", display: "grid", placeItems: "center", color: "var(--ok)", fontWeight: 800, fontSize: 12 }}>
              <Phone size={14} />
            </div>
          </div>
          <div className="stat-value">{booked}</div>
          <div className="stat-sub">
            {calls.length ? `${Math.round((booked / calls.length) * 100)}% booking rate` : "—"}
          </div>
        </div>
        <div className="card stat hover-lift reveal delay-225">
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 8 }}>
            <div className="tiny faint" style={{ fontWeight: 600 }}>Voice spend</div>
            <div style={{ width: 30, height: 30, borderRadius: 9, background: "var(--accent-soft)", display: "grid", placeItems: "center", color: "var(--accent-ink)", fontWeight: 800, fontSize: 12 }}>
              <DollarSign size={14} />
            </div>
          </div>
          <div className="stat-value">{money(totalCost)}</div>
          <div className="stat-sub">{report.calls_total} calls · 7 days</div>
        </div>
      </div>

      <div className={`card hover-lift reveal delay-300`}>
        {calls.length === 0 ? (
          <div className="empty animate-in delay-375">
            <div style={{ width: 56, height: 56, borderRadius: 16, background: "var(--surface-2)", border: "1px solid var(--border)", display: "grid", placeItems: "center", margin: "0 auto 16px", color: "var(--faint)", fontSize: 26 }}>
              <Phone size={22} />
            </div>
            <h3>No calls yet</h3>
            <p>
              The caller only dials leads with a phone number, no DNC flag, and inside
              quiet hours. Start one from a lead page.
            </p>
          </div>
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
                </tr>
              </thead>
              <tbody className="stagger">
                {calls.map((call) => (
                  <tr key={call.id} className="reveal">
                    <td>
                      <Link href={`/leads/${call.lead_id}`} style={{ color: "var(--ink)" }}>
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
                    <td className="right mono small">{money(call.cost_usd)}</td>
                    <td className="small muted">{relative(call.created_at)}</td>
                    <td className="right">
                      <Link className="btn btn-icon btn-ghost" href={`/leads/${call.lead_id}`} aria-label="Open lead">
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
