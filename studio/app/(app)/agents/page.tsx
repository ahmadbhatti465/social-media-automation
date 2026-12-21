import Link from "next/link";

import { requireUser } from "@/lib/auth";
import { resolveClient } from "@/lib/queries";
import { can } from "@/lib/rbac";
import { createAgentAction } from "@/lib/runtime/actions";
import { listAgents } from "@/lib/runtime/agents";
import { TEMPLATES } from "@/lib/runtime/templates";
import { getCapacity, haltState } from "@/lib/runtime/capacity";
import { killSwitchAction } from "@/lib/runtime/actions";

export const dynamic = "force-dynamic";

export default async function AgentsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const user = await requireUser();
  const client = await resolveClient(user);
  const sp = await searchParams;
  const [agents, cap, halt] = await Promise.all([listAgents(client.id), getCapacity(client.id), haltState(client.id)]);
  const canManage = can(user.role, "manage_agents");

  return (
    <>
      <div className="page-head animate-in delay-75">
        <div>
          <h1>Agents</h1>
          <p>Managed agents run tasks across your tools. Risky actions wait for a human; every step is logged.</p>
        </div>
        <div className="row" style={{ gap: 8 }}>
          <Link className="btn btn-ghost" href="/inbox">Approval inbox</Link>
          {canManage ? <Link className="btn btn-ghost" href="/agents/tools">Tools &amp; connections</Link> : null}
          {can(user.role, "manage_policy") ? <Link className="btn btn-ghost" href="/agents/policies">Guardrails</Link> : null}
        </div>
      </div>
      {sp.error ? <div className="notice notice-danger" role="alert">{sp.error}</div> : null}
      {halt.halted ? <div className="notice notice-danger" role="alert"><strong>All agents are halted.</strong> {halt.reason}</div> : null}

      <section className="card" style={{ marginBottom: 16 }}>
        <div className="card-head"><h3>Capacity</h3></div>
        <div className="card-pad grid grid-3">
          <Meter label="Running now" used={cap.usage.executing} limit={cap.limits.concurrent_runs} />
          <Meter label="Runs this period" used={cap.usage.runsThisPeriod} limit={cap.limits.runs_per_month} />
          <Meter label="Tokens this period" used={cap.usage.tokensThisPeriod} limit={cap.limits.tokens_per_month} />
          <Meter label="Agents" used={cap.usage.agents} limit={cap.limits.agents} />
          <Meter label="Seats" used={cap.usage.members + cap.usage.pendingInvites} limit={cap.limits.seats} />
          <p className="tiny faint">Open runs: {cap.usage.open}. Runs over your concurrency limit wait their turn; they are not dropped.</p>
        </div>
        {canManage ? (
          <form action={killSwitchAction} className="card-pad row" style={{ gap: 8 }}>
            <input type="hidden" name="on" value={halt.halted ? "0" : "1"} />
            {halt.halted ? null : <input className="input" name="reason" placeholder="Reason (optional)" />}
            <button className={`btn ${halt.halted ? "" : "btn-ghost"}`} type="submit">{halt.halted ? "Resume all agents" : "Emergency stop: halt all agents"}</button>
          </form>
        ) : null}
      </section>

      <div className="grid grid-2" style={{ alignItems: "start" }}>
        <section className="card">
          <div className="card-head"><h3>Your agents</h3></div>
          <ul className="stack card-pad">
            {agents.map((a) => (
              <li key={a.id} className="row" style={{ justifyContent: "space-between" }}>
                <span><Link href={`/agents/${a.id}`}><strong>{a.name}</strong></Link> <small className="tiny faint">{a.template} · {a.autonomy} · v{a.version}</small></span>
                <span className={`badge${a.status === "paused" ? " badge-warn" : ""}`}>{a.status}</span>
              </li>
            ))}
            {agents.length === 0 ? <li className="tiny faint">No agents yet — create one from a template.</li> : null}
          </ul>
        </section>

        <section className="card">
          <div className="card-head"><h3>New agent</h3></div>
          {canManage ? (
            <form action={createAgentAction} className="card-pad stack">
              <select className="input" name="template" defaultValue="research-assistant">
                {TEMPLATES.filter((t) => !t.workflowHref).map((t) => <option key={t.id} value={t.id}>{t.name} — {t.description}</option>)}
              </select>
              <input className="input" name="name" placeholder="Name (e.g. Lead outreach)" required minLength={2} maxLength={60} />
              <select className="input" name="autonomy" defaultValue="manual">
                <option value="manual">Manual — a human approves every non-read action</option>
                <option value="assisted">Assisted — medium-risk actions run automatically</option>
                <option value="auto">Auto — high-risk actions run only if workspace autopilot is on</option>
              </select>
              <button className="btn" type="submit">Create agent</button>
              <p className="tiny faint">Tools and the prompt come from the template; you can change them on the next screen.</p>
            </form>
          ) : <p className="card-pad tiny faint">Only admins can create agents.</p>}
          {TEMPLATES.filter((t) => t.workflowHref).map((t) => (
            <p key={t.id} className="card-pad tiny"><strong>{t.name}</strong>: {t.description} <Link href={t.workflowHref!}>Open Command Center →</Link></p>
          ))}
        </section>
      </div>
    </>
  );
}

function Meter({ label, used, limit }: { label: string; used: number; limit: number }) {
  const unlimited = limit >= Number.MAX_SAFE_INTEGER;
  const pct = unlimited ? 0 : Math.min(100, Math.round((used / limit) * 100));
  return (
    <div>
      <div className="row" style={{ justifyContent: "space-between" }}><span className="tiny">{label}</span><span className="tiny faint">{used.toLocaleString()} / {unlimited ? "∞" : limit.toLocaleString()}</span></div>
      <progress value={pct} max={100} style={{ width: "100%" }} />
    </div>
  );
}
