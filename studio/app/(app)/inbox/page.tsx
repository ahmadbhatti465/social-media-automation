import Link from "next/link";

import { requireUser } from "@/lib/auth";
import { fmtTime } from "@/lib/format";
import { pendingApprovalCount, resolveClient } from "@/lib/queries";
import { can } from "@/lib/rbac";
import { decideApprovalAction } from "@/lib/runtime/actions";
import { canDecide as mayDecide, listPendingApprovals } from "@/lib/runtime/approvals";
import { withTenant } from "@/lib/tenant";

export const dynamic = "force-dynamic";

export default async function InboxPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const user = await requireUser();
  const client = await resolveClient(user);
  const sp = await searchParams;
  const [items, content, goalPosts, replies] = await Promise.all([
    listPendingApprovals(client.id),
    pendingApprovalCount(client.id),
    withTenant(client.id, async (db) => (await db.query<{ n: number }>(`SELECT count(*)::int n FROM campaign_posts WHERE client_id=$1 AND approval_status='pending'`, [client.id])).rows[0].n),
    withTenant(client.id, async (db) => (await db.query<{ n: number }>(`SELECT count(*)::int n FROM comment_replies WHERE client_id=$1 AND status='pending'`, [client.id])).rows[0].n),
  ]);
  const canDecide = can(user.role, "approve");
  const canApprove = (a: (typeof items)[number]) => mayDecide(user, a, "approved") === null;

  return (
    <>
      <div className="page-head animate-in delay-75">
        <div><h1>Approval inbox</h1><p>Everything waiting on a human, across agents and campaigns.</p></div>
      </div>
      {sp.error ? <div className="notice notice-danger" role="alert">{sp.error}</div> : null}
      {sp.done ? <div className="notice">Decision recorded ({sp.done}).</div> : null}

      <div className="grid grid-3" style={{ marginBottom: 16 }}>
        <Link className="card card-pad" href="/inbox"><strong>{items.length}</strong><br /><span className="tiny faint">Agent actions</span></Link>
        <Link className="card card-pad" href="/approvals"><strong>{content}</strong><br /><span className="tiny faint">Content approvals</span></Link>
        <Link className="card card-pad" href="/command-center"><strong>{goalPosts + replies}</strong><br /><span className="tiny faint">Campaign posts &amp; replies</span></Link>
      </div>

      <section className="card">
        <div className="card-head"><h3>Agent actions waiting</h3></div>
        <ul className="stack card-pad">
          {items.map((a) => (
            <li key={a.id} className="stack">
              <div><strong>{a.agent_name}</strong> wants to run <code>{a.tool}</code> <span className={`badge ${a.risk_tier === "HIGH" ? "badge-danger" : "badge-warn"}`}>{a.risk_tier}</span>
                <span className="tiny faint"> · {fmtTime(a.requested_at)}{a.expires_at ? ` · expires ${fmtTime(a.expires_at)}` : ""} · <Link href={`/runs/${a.run_id}`}>view run</Link></span></div>
              {a.reasons?.length ? <p className="tiny">Why: {a.reasons.join("; ")}.{a.escalated_at ? <span className="badge badge-danger"> escalated</span> : null} Needs: <strong>{a.required_role}</strong>.</p> : null}
              <pre className="tiny" style={{ whiteSpace: "pre-wrap", margin: 0 }}>{JSON.stringify(a.payload?.input ?? {}, null, 2)}</pre>
              {canDecide && !canApprove(a) ? <p className="tiny faint">You can reject this, but approving needs a {a.required_role} (or a different person than the requester).</p> : null}
              {canDecide ? (
                <form action={decideApprovalAction} className="row" style={{ gap: 8 }}>
                  <input type="hidden" name="id" value={a.id} />
                  <input className="input" name="note" placeholder="Note (optional)" />
                  <button className="btn" name="decision" value="approved" type="submit">Approve</button>
                  <button className="btn btn-ghost" name="decision" value="rejected" type="submit">Reject</button>
                </form>
              ) : <p className="tiny faint">Your role can't decide approvals.</p>}
            </li>
          ))}
          {items.length === 0 ? <li className="tiny faint">Nothing waiting. 🎉</li> : null}
        </ul>
      </section>
    </>
  );
}
