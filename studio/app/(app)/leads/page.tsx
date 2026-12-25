import Link from "next/link";

import { requireUser } from "@/lib/auth";
import { relative, titleCase } from "@/lib/format";
import { listLeads, resolveClient } from "@/lib/queries";
import { ChevronRight } from "../components/icons";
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

      <nav className="tabs animate-in delay-150" aria-label="Filter by status">
        {STATUSES.map((s) => (
          <Link
            key={s}
            href={`/leads?status=${s}`}
            className={`tab${(status ?? "all") === s ? " active" : ""}`}
            aria-current={(status ?? "all") === s ? "page" : undefined}
          >
            {titleCase(s)}
          </Link>
        ))}
      </nav>

      <div className="card reveal delay-150">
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
                  <th><span className="sr-only">Open</span></th>
                </tr>
              </thead>
              <tbody>
                {leads.map((lead) => (
                  <tr key={lead.id}>
                    <td>
                      <Link href={`/leads/${lead.id}`}>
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
                    <td className="small muted">{relative(lead.updated_at, client)}</td>
                    <td className="right">
                      <Link className="btn btn-icon btn-sm btn-ghost" href={`/leads/${lead.id}`} aria-label="Open lead">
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
