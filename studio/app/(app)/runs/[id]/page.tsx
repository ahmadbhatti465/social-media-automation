import { notFound } from "next/navigation";
import Link from "next/link";

import { requireUser } from "@/lib/auth";
import { fmtTime } from "@/lib/format";
import { resolveClient } from "@/lib/queries";
import { can } from "@/lib/rbac";
import { cancelRunAction, decideApprovalAction } from "@/lib/runtime/actions";
import { withTenant } from "@/lib/tenant";
import { LiveRefresh } from "./live";

export const dynamic = "force-dynamic";

const ACTIVE = ["QUEUED", "RUNNING", "AWAITING_APPROVAL"];

export default async function RunPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const user = await requireUser();
  const client = await resolveClient(user);
  const data = await withTenant(client.id, async (db) => {
    const run = (await db.query<{ id: string; agent_id: string; status: string; input: { instruction?: string }; result: string; error: string; cost_usd: number; steps_count: number; created_at: string; agent_snapshot: { name: string; version: number; autonomy: string }; mode: string; tainted: boolean }>(
      `SELECT id, agent_id, status, input, result, error, cost_usd::float, steps_count, created_at, agent_snapshot, mode, tainted FROM runs WHERE id=$1 AND client_id=$2`, [id, client.id])).rows[0];
    if (!run) return null;
    const steps = (await db.query<{ seq: string; kind: string; tool: string; risk_tier: string; status: string; message: string; cost_usd: number; created_at: string }>(
      `SELECT seq, kind, tool, risk_tier, status, message, cost_usd::float, created_at FROM run_steps WHERE run_id=$1 ORDER BY seq`, [id])).rows;
    const approvals = (await db.query<{ id: string; tool: string; summary: string; payload: unknown }>(
      `SELECT id, tool, summary, payload FROM approval_requests WHERE run_id=$1 AND status='pending'`, [id])).rows;
    return { run, steps, approvals };
  });
  if (!data) notFound();
  const { run, steps, approvals } = data;
  const active = ACTIVE.includes(run.status);

  return (
    <>
      <LiveRefresh active={active && run.status !== "AWAITING_APPROVAL"} />
      <div className="page-head animate-in delay-75">
        <div>
          <h1>{(run.input.instruction ?? "Run").slice(0, 80)}</h1>
          <p><Link href={`/agents/${run.agent_id}`}>{run.agent_snapshot.name}</Link> v{run.agent_snapshot.version} · {run.agent_snapshot.autonomy} · {run.steps_count} steps · ${run.cost_usd.toFixed(3)} · started {fmtTime(run.created_at)}</p>
        </div>
        <div className="row" style={{ gap: 8 }}>
          {run.mode === "dry_run" ? <span className="badge badge-accent">dry run</span> : null}
          {run.tainted ? <span className="badge badge-warn" title="Read content that looked like a prompt injection; risky actions need approval">injection flagged</span> : null}
          <span className="badge">{run.status.replace("_", " ").toLowerCase()}</span>
          {active && can(user.role, "run_agents") ? <form action={cancelRunAction}><input type="hidden" name="id" value={id} /><button className="btn btn-ghost" type="submit">Cancel run</button></form> : null}
        </div>
      </div>

      {approvals.length ? (
        <section className="card" style={{ marginBottom: 16 }}>
          <div className="card-head"><h3>Waiting for your approval</h3></div>
          <ul className="stack card-pad">
            {approvals.map((a) => (
              <li key={a.id} className="stack">
                <code>{a.summary}</code>
                {can(user.role, "approve") ? (
                  <form action={decideApprovalAction} className="row" style={{ gap: 8 }}>
                    <input type="hidden" name="id" value={a.id} />
                    <input className="input" name="note" placeholder="Note (optional)" />
                    <button className="btn" name="decision" value="approved" type="submit">Approve</button>
                    <button className="btn btn-ghost" name="decision" value="rejected" type="submit">Reject</button>
                  </form>
                ) : <p className="tiny faint">An approver must decide.</p>}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {run.result ? <section className="card" style={{ marginBottom: 16 }}><div className="card-head"><h3>Result</h3></div><p className="card-pad" style={{ whiteSpace: "pre-wrap" }}>{run.result}</p></section> : null}
      {run.error ? <div className="notice notice-danger" role="alert">{run.error}</div> : null}

      <section className="card">
        <div className="card-head"><h3>Timeline</h3></div>
        <ul className="stack card-pad">
          {steps.map((s) => (
            <li key={s.seq} className="tiny">
              <strong>{s.kind}</strong> {s.tool ? <code>{s.tool}</code> : null} {s.risk_tier !== "LOW" && s.kind !== "llm" ? <span className="badge badge-warn">{s.risk_tier}</span> : null}{" "}
              {s.status !== "ok" ? <span className={`badge ${s.status === "error" ? "badge-danger" : "badge-warn"}`}>{s.status}</span> : null}{" "}
              {s.message} <span className="faint">· {fmtTime(s.created_at)}{s.cost_usd > 0 ? ` · $${s.cost_usd.toFixed(4)}` : ""}</span>
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}
