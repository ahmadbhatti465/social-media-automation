import Link from "next/link";

import { requireUser } from "@/lib/auth";
import { relative, titleCase } from "@/lib/format";
import { listLeads, resolveClient } from "@/lib/queries";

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

      <div className="inline animate-in delay-150" style={{ marginBottom: 18 }}>
        {STATUSES.map((s) => (
          <Link
            key={s}
            href={`/leads?status=${s}`}
            className={`badge${(status ?? "all") === s ? " badge-accent" : ""}`}
            style={{ textDecoration: "none" }}
          >
            {titleCase(s)}
          </Link>
        ))}
      </div>

      <div className="card reveal delay-225">
        {leads.length === 0 ? (
          <div className="empty animate-in delay-300">
            <h3>No leads in this view</h3>
            <p>Inbound leads land here from Zillow, forms, DMs and missed calls.</p>
          </div>
        ) : (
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
            <tbody>
              {leads.map((lead) => (
                <tr key={lead.id}>
                  <td>
                    <Link href={`/leads/${lead.id}`}>{lead.contact_name || "Unnamed"}</Link>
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
                    <span className="badge">{titleCase(lead.status)}</span>
                  </td>
                  <td className="small muted">{titleCase(lead.source)}</td>
                  <td className="small mono">{lead.phone || lead.email || "—"}</td>
                  <td className="small muted">{relative(lead.updated_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}
