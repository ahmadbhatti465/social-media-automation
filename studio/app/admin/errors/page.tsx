import Link from "next/link";

import { fmtDateTime } from "@/lib/format";
import { listErrorGroups } from "@/lib/ops/errors";
import { resolveErrorAction } from "@/lib/platform/actions";
import { requireOperator } from "@/lib/platform/guard";
import { Notice } from "../notice";

export const dynamic = "force-dynamic";

export default async function ErrorsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  await requireOperator();
  const sp = await searchParams;
  const status = sp.status === "resolved" ? "resolved" : "open";
  const groups = await listErrorGroups(status);
  return (
    <>
      <div className="page-head"><div><h1>Errors</h1><p>Uncaught failures from the web app, API and worker, grouped. Credentials and personal data are removed before storing.</p></div>
        <div className="row" style={{ gap: 8 }}><Link className={`btn btn-sm ${status === "open" ? "" : "btn-ghost"}`} href="/admin/errors">Open</Link><Link className={`btn btn-sm ${status === "resolved" ? "" : "btn-ghost"}`} href="/admin/errors?status=resolved">Resolved</Link></div></div>
      <Notice sp={sp} />
      <div className="table-wrap"><table className="table">
        <thead><tr><th>Error</th><th>Where</th><th>Times</th><th>Workspaces</th><th>Last seen</th><th><span className="sr-only">Action</span></th></tr></thead>
        <tbody>
          {groups.map((g) => (
            <tr key={g.fingerprint}>
              <td><Link href={`/admin/errors/${g.fingerprint}`}>{g.name}</Link><div className="tiny faint">{g.message.slice(0, 160)}</div></td>
              <td className="tiny">{g.source}<br /><code>{g.location}</code></td><td>{g.occurrences}</td><td>{g.workspaces}</td><td className="tiny">{fmtDateTime(g.last_seen)}</td>
              <td><form action={resolveErrorAction}><input type="hidden" name="fingerprint" value={g.fingerprint} /><input type="hidden" name="status" value={status === "open" ? "resolved" : "open"} /><button className="btn btn-ghost btn-sm" type="submit">{status === "open" ? "Resolve" : "Reopen"}</button></form></td>
            </tr>
          ))}
          {!groups.length ? <tr><td colSpan={6} className="faint">No {status} errors.</td></tr> : null}
        </tbody>
      </table></div>
    </>
  );
}
