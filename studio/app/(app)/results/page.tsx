import Link from "next/link";

import { requireUser } from "@/lib/auth";
import { fmtDate, titleCase } from "@/lib/format";
import { resolveClient } from "@/lib/queries";
import { monthName, monthResults, parseMonth, planPrice, shift, thisMonth } from "@/lib/results";
import { EmptyState } from "../components/empty-state";
import { StatCard } from "../components/stat-card";

export const dynamic = "force-dynamic";

export default async function ResultsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const client = await resolveClient(await requireUser());
  const month = parseMonth((await searchParams).month, client.timezone);
  const r = await monthResults(client, month);
  const next = shift(month, 1), current = thisMonth(client.timezone);
  return (
    <>
      <div className="page-head animate-in delay-75">
        <div><h1>Results</h1><p>What your posts brought in, in {monthName(month, client)}{month.key === current.key ? " so far" : ""}.</p></div>
        <nav className="actions" aria-label="Month">
          <Link className="btn" href={`/results?month=${shift(month, -1).key}`}>Earlier</Link>
          {next.key <= current.key ? <Link className="btn" href={`/results?month=${next.key}`}>Later</Link> : null}
        </nav>
      </div>
      <div className="grid grid-4 stat-grid section">
        <StatCard value={r.visits} label="Visits from your links" sub={`${r.published} ${r.published === 1 ? "post" : "posts"} published`} />
        <StatCard value={r.leads} label="New leads" sub={`${r.leadsFromPosts} came from a post`} />
        <StatCard value={r.bookings} label="Appointments booked" sub={`${r.won} won`} />
        <StatCard value={r.costPerLead || "—"} label="Plan price for each lead" sub={planPrice(r, client)} />
      </div>
      {r.best ? (
        <section className="card card-pad stack section">
          <h2 className="card-title">Your best post</h2>
          <p className="lead-quote" dir="auto">{r.best.hook}</p>
          <p className="small muted">{titleCase(r.best.platform)}: {r.best.why}. <Link className="login-inline-link" href={`/command-center/${r.best.goal_id}`}>Open the campaign</Link></p>
        </section>
      ) : null}
      <section className="card">
        <div className="card-head"><h2>Post by post</h2></div>
        <div className="card-pad">
          {r.posts.length ? (
            <div className="table-wrap"><table className="table">
              <thead><tr><th>Post</th><th>Out on</th><th className="right">Visits</th><th className="right">Leads</th><th className="right">Bookings</th><th className="right">Reactions</th></tr></thead>
              <tbody>{r.posts.map((p) => (
                <tr key={p.id}>
                  <td><Link href={`/command-center/${p.goal_id}`} dir="auto">{p.hook || "Post"}</Link><div className="tiny faint">{titleCase(p.platform)}{p.tracked ? "" : ", no tracked link"}</div></td>
                  <td>{fmtDate(p.scheduled_at, client)}</td>
                  <td className="right">{p.tracked ? p.visits : "—"}</td><td className="right">{p.tracked ? p.leads : "—"}</td><td className="right">{p.tracked ? p.booked : "—"}</td><td className="right">{p.engagements}</td>
                </tr>
              ))}</tbody>
            </table></div>
          ) : <EmptyState icon="analytics" title="Nothing published in this month" action={{ href: "/command-center", label: "Start a campaign" }}>Posts from your campaigns appear here with the visits and leads their links brought.</EmptyState>}
        </div>
      </section>
      <p className="tiny faint" style={{ marginTop: 18 }}>Visits and leads are counted by our own links: the same person counts once in 30 minutes, and robots are left out. Reactions are what the platforms report in total since the post went out. Get this by email on the 1st: <Link className="login-inline-link" href="/settings/automation">turn it on under Automation</Link>.</p>
    </>
  );
}
