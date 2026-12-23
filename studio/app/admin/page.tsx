import Link from "next/link";

import { fmtDateTime } from "@/lib/format";
import { openErrorCount } from "@/lib/ops/errors";
import { listWorkspaces } from "@/lib/platform/admin";
import { requireOperator } from "@/lib/platform/guard";

export const dynamic = "force-dynamic";

export default async function AdminHome({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  await requireOperator();
  const sp = await searchParams;
  const q = (sp.q ?? "").slice(0, 100), page = Math.min(10_000, Math.max(0, Math.trunc(Number(sp.page)) || 0));
  const [{ rows, more }, errors] = await Promise.all([listWorkspaces(q, page), openErrorCount()]);
  const link = (p: number) => `/admin?${new URLSearchParams({ ...(q ? { q } : {}), page: String(p) })}`;
  return (
    <>
      <div className="page-head"><div><h1>Workspaces</h1><p><Link href="/admin/errors">{errors} open {errors === 1 ? "error" : "errors"}</Link></p></div>
        <form className="row" style={{ gap: 8 }}><input className="input" name="q" defaultValue={q} placeholder="Name, id or member email" aria-label="Search workspaces" /><button className="btn" type="submit">Search</button></form></div>
      <div className="table-wrap"><table className="table">
        <thead><tr><th>Workspace</th><th>Plan</th><th>Open runs</th><th>Runs, 24h</th><th>Failed, 24h</th><th>Last sign-in</th></tr></thead>
        <tbody>
          {rows.map((w) => (
            <tr key={w.id}>
              <td><Link href={`/admin/workspaces/${w.id}`}>{w.name}</Link> {w.status !== "active" ? <span className="badge badge-danger">{w.status === "paused" ? "suspended" : w.status}</span> : null} {w.halted ? <span className="badge badge-warn">agents halted</span> : null}</td>
              <td>{w.plan}{w.sub_status && w.sub_status !== "active" ? ` (${w.sub_status})` : ""}</td><td>{w.open_runs}</td><td>{w.runs_24h}</td>
              <td>{w.failed_24h ? <span className="badge badge-danger">{w.failed_24h}</span> : 0}</td><td>{w.last_login ? fmtDateTime(w.last_login) : "never"}</td>
            </tr>
          ))}
          {!rows.length ? <tr><td colSpan={6} className="faint">No workspaces match.</td></tr> : null}
        </tbody>
      </table></div>
      <div className="row" style={{ gap: 8, marginTop: 12 }}>{page > 0 ? <Link className="btn btn-ghost" href={link(page - 1)}>Newer</Link> : null}{more ? <Link className="btn btn-ghost" href={link(page + 1)}>Older</Link> : null}</div>
    </>
  );
}
