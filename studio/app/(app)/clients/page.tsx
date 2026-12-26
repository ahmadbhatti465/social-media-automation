import Link from "next/link";
import { redirect } from "next/navigation";

import { requireUser } from "@/lib/auth";
import { clientsOverview } from "@/lib/clients";
import { fmtDateTime, usd } from "@/lib/format";
import { platformLevel } from "@/lib/platform/admin";
import type { Client } from "@/lib/types";
import { switchWorkspaceAction } from "@/lib/workspace-actions";

export const dynamic = "force-dynamic";

function Open({ to, next, className, children }: { to: string; next: string; className: string; children: React.ReactNode }) {
  return <form action={switchWorkspaceAction}><input type="hidden" name="to" value={to} /><input type="hidden" name="next" value={next} /><button type="submit" className={className}>{children}</button></form>;
}

export default async function ClientsPage() {
  const user = await requireUser();
  if (user.support) redirect("/");
  const [rows, level] = await Promise.all([clientsOverview(user.id), platformLevel(user.id)]);
  if (rows.length < 2 && level !== "admin") redirect("/");
  const need = rows.filter((r) => r.problems.length).length;
  return (
    <>
      <div className="page-head animate-in delay-75">
        <div><h1>Clients</h1><p>{need ? `${need} of ${rows.length} ${need === 1 ? "needs" : "need"} your attention.` : "Nothing needs your attention."}</p></div>
        {level === "admin" ? <div className="actions"><Link className="btn btn-primary" href="/clients/new">Add client</Link></div> : null}
      </div>
      <div className="table-wrap"><table className="table clients-table">
        <thead><tr><th>Client</th><th>To do</th><th>With the client</th><th>Next post</th><th className="right">Leads this month</th><th className="right">AI cost this month</th></tr></thead>
        <tbody>
          {rows.map((r) => {
            const c = r.facts as unknown as Client, f = r.facts;
            return (
              <tr key={r.id}>
                <td><Open to={r.id} next="/" className="link-button">{r.name}</Open>{r.id === user.client_id ? <span className="tiny faint">open now</span> : null}</td>
                <td><div className="chips">{r.problems.map((p) => <Open key={p.text} to={r.id} next={p.href} className={`badge ${p.level === "danger" ? "badge-danger" : "badge-warn"}`}>{p.text}</Open>)}{r.problems.length ? null : <span className="badge badge-ok">All good</span>}</div></td>
                <td>{f.with_client ? <>{f.with_client} {f.with_client === 1 ? "post" : "posts"}<small className="tiny faint" style={{ display: "block" }}>{r.waitingDays ? `sent ${r.waitingDays} ${r.waitingDays === 1 ? "day" : "days"} ago` : "sent today"}</small></> : <span className="faint">None</span>}</td>
                <td>{f.next_post ? fmtDateTime(f.next_post, c) : <span className="faint">None</span>}</td>
                <td className="right mono">{f.leads}</td>
                <td className="right mono">{usd(f.cost, c)}{f.cap ? <small className="tiny faint" style={{ display: "block" }}>of {usd(f.cap, c)}</small> : null}</td>
              </tr>
            );
          })}
          {!rows.length ? <tr><td colSpan={6} className="faint">No clients yet.</td></tr> : null}
        </tbody>
      </table></div>
    </>
  );
}
