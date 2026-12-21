import Link from "next/link";

import { requireUser } from "@/lib/auth";
import { relative, titleCase } from "@/lib/format";
import { listLeads, resolveClient } from "@/lib/queries";
import { Search, ChevronRight } from "../components/icons";
import { EmptyState } from "../components/empty-state";

export const dynamic = "force-dynamic";

const STATUSES = [
  "all",
  "new",
  "qualified",
  "contacted",
  "replied",
  "booked",
  "won",
  "lost",
  "dnc",
];

export default async function LeadsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const user = await requireUser();
  const client = await resolveClient(user);
  const sp = await searchParams;
  const status = sp.status && sp.status !== "all" ? sp.status : null;
  const leads = await listLeads(client.id, { status, limit: 200 });

  return (
    <>
      <div className="page-head animate-in delay-75">
        <div>
          <h1>Leads</h1>
          <p>
            Scored by intent, timeline, financing and consent. A low score is more
            useful than a flattering one.
          </p>
        </div>
      </div>

      <div className="inline stagger animate-in delay-150" style={{ marginBottom: 20 }}>
        {STATUSES.map((s) => (
          <Link
            key={s}
            href={`/leads?status=${s}`}
            className={`badge ${(status ?? "all") === s ? " badge-accent" : " badge-outline"}`}
            style={{ textDecoration: "none", cursor: "pointer" }}
          >
            {titleCase(s)}
          </Link>
        ))}
      </div>

      <div className={`card hover-lift reveal delay-225`}>
        {leads.length === 0 ? (
          <EmptyState bare icon="leads" title="No leads in this view">Inbound leads land here from Zillow, forms, DMs and missed calls.</EmptyState>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Score</th>
                  <th>Status</th>
                  <th>Source</th>
                  <th>Contact</th>
                  <th>Updated</th>
                </tr>
              </thead>
              <tbody className="stagger">
                {leads.map((lead) => (
                  <tr key={lead.id} className="reveal">
                    <td>
                      <Link href={`/leads/${lead.id}`} style={{ color: "var(--ink)" }}>
                        {lead.contact_name || "Unnamed"}
                      </Link>
                      {lead.city ? <div className="tiny faint">{lead.city}</div> : null}
                    </td>
                    <td>
                      <span
                        className={`badge ${
                          lead.score >= 75
                            ? "badge-ok"
                            : lead.score >= 50
                              ? "badge-warn"
                              : "badge-danger"
                        }`}
                      >
                        {lead.score}
                      </span>
                    </td>
                    <td>
                      <span className="badge badge-outline">{titleCase(lead.status)}</span>
                    </td>
                    <td className="small muted">{titleCase(lead.source)}</td>
                    <td className="small mono">{lead.phone || lead.email || "—"}</td>
                    <td className="small muted">{relative(lead.updated_at)}</td>
                    <td className="right">
                      <Link className="btn btn-icon btn-ghost" href={`/leads/${lead.id}`} aria-label="Open lead">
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

      <p className="tiny faint" style={{ marginTop: 20 }}>
        {leads.length} lead{leads.length !== 1 ? "s" : ""} total · filtered by{" "}
        <b>{titleCase(status ?? "all")}</b>
      </p>
    </>
  );
}
