import { notFound } from "next/navigation";
import Link from "next/link";

import { requireUser } from "@/lib/auth";
import { fmtTime } from "@/lib/format";
import { resolveClient } from "@/lib/queries";
import { can } from "@/lib/rbac";
import { deleteAgentAction, startRunAction, toggleAgentAction, updateAgentAction } from "@/lib/runtime/actions";
import { getAgent } from "@/lib/runtime/agents";
import { BUILTIN_TOOL_NAMES, listHttpTools } from "@/lib/runtime/tools";
import { withTenant } from "@/lib/tenant";

export const dynamic = "force-dynamic";

const STATUS_BADGE: Record<string, string> = { SUCCEEDED: "badge-ok", FAILED: "badge-danger", AWAITING_APPROVAL: "badge-warn", CANCELED: "", RUNNING: "badge-accent", QUEUED: "" };

export default async function AgentPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const sp = await searchParams;
  const user = await requireUser();
  const client = await resolveClient(user);
  const agent = await getAgent(client.id, id);
  if (!agent) notFound();
  const [custom, runs] = await Promise.all([
    listHttpTools(client.id),
    withTenant(client.id, async (db) => (await db.query<{ id: string; status: string; input: { instruction?: string }; created_at: string; cost_usd: number }>(
      `SELECT id, status, input, created_at, cost_usd::float FROM runs WHERE agent_id=$1 AND client_id=$2 AND source='task' ORDER BY created_at DESC LIMIT 15`, [id, client.id])).rows),
  ]);
  const allTools = [...BUILTIN_TOOL_NAMES, ...custom.map((t) => t.name)];
  const canManage = can(user.role, "manage_agents");

  return (
    <>
      <div className="page-head animate-in delay-75">
        <div><h1>{agent.name}</h1><p>{agent.description || `${agent.template} · version ${agent.version}`}</p></div>
        <div className="actions">
          <Link className="btn btn-ghost" href={`/agents/${id}/evals`}>Evaluations</Link>
          <Link className="btn btn-ghost" href={`/agents/${id}/versions`}>Versions</Link>
          {canManage ? <form action={toggleAgentAction}><input type="hidden" name="id" value={id} /><input type="hidden" name="status" value={agent.status === "active" ? "paused" : "active"} /><button className="btn btn-ghost" type="submit">{agent.status === "active" ? "Pause agent" : "Resume agent"}</button></form> : null}
        </div>
      </div>
      {sp.error ? <div className="notice notice-danger" role="alert">{sp.error}</div> : null}
      {sp.saved ? <div className="notice">Saved.</div> : null}

      <div className="grid grid-2" style={{ alignItems: "start" }}>
        <section className="card">
          <div className="card-head"><h3>Run a task</h3></div>
          {can(user.role, "run_agents") ? (
            <form action={startRunAction} className="card-pad stack">
              <input type="hidden" name="agent_id" value={id} />
              <textarea className="input" name="instruction" rows={4} required minLength={3} maxLength={10000} placeholder="What should this agent do?" />
              <label className="tiny"><input type="checkbox" name="dry_run" /> Dry run — read for real, but simulate anything that changes something (no approvals, not billed as a task)</label>
              <button className="btn btn-primary" type="submit" disabled={agent.status !== "active"}>Start run</button>
              {agent.status !== "active" ? <p className="tiny faint">Agent is paused.</p> : null}
            </form>
          ) : <p className="card-pad tiny faint">Your role can't start runs.</p>}
          <div className="card-head"><h3>Recent runs</h3></div>
          <ul className="stack card-pad">
            {runs.map((r) => (
              <li key={r.id} className="row" style={{ justifyContent: "space-between", gap: 8 }}>
                <span><Link href={`/runs/${r.id}`}>{(r.input.instruction ?? "").slice(0, 70) || r.id.slice(0, 8)}</Link> <small className="tiny faint">{fmtTime(r.created_at, client)} · ${r.cost_usd.toFixed(3)}</small></span>
                <span className={`badge ${STATUS_BADGE[r.status] ?? ""}`}>{r.status.replace("_", " ").toLowerCase()}</span>
              </li>
            ))}
            {runs.length === 0 ? <li className="tiny faint">No runs yet.</li> : null}
          </ul>
        </section>

        <section className="card">
          <div className="card-head"><h3>Configuration</h3></div>
          {canManage ? (
            <form action={updateAgentAction} className="card-pad stack">
              <input type="hidden" name="id" value={id} />
              <input className="input" name="name" defaultValue={agent.name} required />
              <input className="input" name="description" defaultValue={agent.description} placeholder="Description" />
              <textarea className="input" name="system_prompt" rows={6} defaultValue={agent.system_prompt} placeholder="Instructions for the agent" />
              <fieldset className="stack tool-list"><legend className="tiny">Allowed tools <span className="faint">(second box = counts as a billable outcome when it succeeds)</span></legend>
                {allTools.map((t) => (
                  <label key={t} className="tiny row" style={{ gap: 8 }}>
                    <input type="checkbox" name="tools" value={t} defaultChecked={agent.tool_allowlist.includes(t)} />
                    <code>{t}</code>
                    <input type="checkbox" name="outcome_tools" value={t} defaultChecked={agent.outcome_tools.includes(t)} title="Billable outcome" />
                  </label>
                ))}
              </fieldset>
              <select className="input" name="autonomy" defaultValue={agent.autonomy}>
                <option value="manual">Manual</option><option value="assisted">Assisted</option><option value="auto">Auto</option>
              </select>
              <div className="row" style={{ gap: 8 }}>
                <label className="tiny">Max steps <input className="input" type="number" name="max_steps" min={1} max={200} defaultValue={agent.max_steps} /></label>
                <label className="tiny">Max cost (USD) <input className="input" type="number" name="max_cost_usd" min={0.1} max={100} step={0.1} defaultValue={agent.max_cost_usd} /></label>
              </div>
              <button className="btn btn-primary" type="submit">Save (creates v{agent.version + 1})</button>
              <p className="tiny faint">Runs already started keep the version they began with.</p>
            </form>
          ) : (
            <div className="card-pad stack tiny">
              <p>Autonomy: <strong>{agent.autonomy}</strong> · tools: {agent.tool_allowlist.join(", ") || "none"}</p>
            </div>
          )}
          {canManage ? <form action={deleteAgentAction} className="card-foot"><input type="hidden" name="id" value={id} /><button className="btn btn-danger" type="submit">Delete agent and its history</button></form> : null}
        </section>
      </div>
    </>
  );
}
