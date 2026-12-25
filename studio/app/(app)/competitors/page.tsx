import {
  addCompetitorAction,
  removeCompetitorAction,
  runCompetitorsAction,
} from "@/lib/actions";
import { requireUser } from "@/lib/auth";
import { latestReport, listCompetitors, PLATFORMS } from "@/lib/competitors";
import { fmtTime, num, titleCase } from "@/lib/format";
import { resolveClient } from "@/lib/queries";

export const dynamic = "force-dynamic";

export default async function CompetitorsPage() {
  const user = await requireUser();
  const client = await resolveClient(user);
  const [competitors, report] = await Promise.all([
    listCompetitors(client.id),
    latestReport(client.id),
  ]);
  const a = report?.analysis;

  return (
    <>
      <div className="page-head animate-in delay-75">
        <div>
          <h1>Competitors</h1>
          <p>
            Tracked daily. Posts are ranked by how far they beat that account&apos;s normal
            engagement and how well they match your niche — then turned into better, original drafts.
          </p>
        </div>
        <div className="actions">
          <form action={runCompetitorsAction}>
            <input type="hidden" name="client_id" value={client.id} />
            <button className="btn btn-primary" type="submit">Run analysis now</button>
          </form>
        </div>
      </div>

      <div className="grid grid-2" style={{ alignItems: "start" }}>
        <section className="card">
          <div className="card-head"><h3>Tracked accounts</h3></div>
          <div className="card-pad stack">
            <form action={addCompetitorAction} className="stack">
              <input type="hidden" name="client_id" value={client.id} />
              <input className="input" name="name" placeholder="Name (optional)" />
              <select className="input" name="platform" defaultValue="instagram">
                {PLATFORMS.map((p) => <option key={p} value={p}>{titleCase(p)}</option>)}
              </select>
              <input className="input" name="handle" placeholder="@handle or profile URL" required />
              <button className="btn" type="submit">Add competitor</button>
            </form>
            {competitors.length === 0 ? (
              <p className="tiny faint">No competitors yet. Add 5–10 local agents you compete with.</p>
            ) : (
              <div className="table-wrap"><table className="table">
                <thead><tr><th>Account</th><th>Followers</th><th>Last sync</th><th /></tr></thead>
                <tbody>
                  {competitors.map((c) => (
                    <tr key={c.id}>
                      <td>
                        {titleCase(c.platform)} · @{c.handle}
                        {c.last_error ? <div className="tiny danger-text">{c.last_error}</div> : null}
                      </td>
                      <td>{num(c.followers)}</td>
                      <td>{c.last_synced_at ? fmtTime(new Date(c.last_synced_at), client) : "never"}</td>
                      <td>
                        <form action={removeCompetitorAction}>
                          <input type="hidden" name="client_id" value={client.id} />
                          <input type="hidden" name="id" value={c.id} />
                          <button className="btn btn-ghost" type="submit">Remove</button>
                        </form>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table></div>
            )}
          </div>
        </section>

        <section className="card">
          <div className="card-head"><h3>How to beat them</h3></div>
          <div className="card-pad stack">
            {!a || (!a.suggestions?.length && !a.patterns?.length) ? (
              <p className="tiny faint">Run the analysis to get patterns, gaps and suggestions.</p>
            ) : (
              <>
                <List title="What is working" items={a.patterns} />
                <List title="Gaps you can own" items={a.gaps} />
                {a.suggestions.map((s, i) => (
                  <div key={i}>
                    <strong>{s.title}</strong>
                    <p className="tiny">{s.why}</p>
                    <p className="tiny"><em>Beat them by:</em> {s.beat_them_by}</p>
                  </div>
                ))}
                {a.drafted_content_ids?.length ? (
                  <p className="tiny">{a.drafted_content_ids.length} original draft(s) added to Approvals.</p>
                ) : null}
                {a.notes?.map((n, i) => <p key={i} className="tiny faint">{n}</p>)}
              </>
            )}
          </div>
        </section>
      </div>

      <section className="card section-top">
        <div className="card-head">
          <h3>Top competitor content {report ? `· ${report.report_date}` : ""}</h3>
        </div>
        <div className="card-pad">
          {!report || report.ranking.length === 0 ? (
            <p className="tiny faint">Nothing ranked yet.</p>
          ) : (
            <div className="table-wrap"><table className="table">
              <thead>
                <tr><th>#</th><th>Account</th><th>Format</th><th>Post</th><th>vs. normal</th><th>Niche fit</th><th>Score</th></tr>
              </thead>
              <tbody>
                {report.ranking.map((r) => (
                  <tr key={`${r.account}-${r.rank}`}>
                    <td>{r.rank}</td>
                    <td>{titleCase(r.platform)} · @{r.account}</td>
                    <td>{titleCase(r.format)}</td>
                    <td style={{ maxWidth: 360 }}>
                      {r.url && /^https?:\/\//.test(r.url) ? (
                        <a href={r.url} target="_blank" rel="noopener noreferrer">{r.caption.slice(0, 110)}</a>
                      ) : r.caption.slice(0, 110)}
                    </td>
                    <td>{r.outlier}×</td>
                    <td>{Math.round(r.relevance * 100)}%</td>
                    <td><strong>{r.score}</strong></td>
                  </tr>
                ))}
              </tbody>
            </table></div>
          )}
          <p className="tiny faint" style={{ marginTop: 12 }}>
            Drafts are written fresh and never reuse a competitor&apos;s wording. They still pass
            the advertising check and your approval before anything is published.
          </p>
        </div>
      </section>
    </>
  );
}

function List({ title, items }: { title: string; items?: string[] }) {
  if (!items?.length) return null;
  return (
    <div>
      <strong>{title}</strong>
      <ul>{items.map((x, i) => <li key={i} className="tiny">{x}</li>)}</ul>
    </div>
  );
}
