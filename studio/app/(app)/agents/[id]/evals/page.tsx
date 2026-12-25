import Link from "next/link";
import { notFound } from "next/navigation";

import { requireUser } from "@/lib/auth";
import { addCaseAction, cancelEvalAction, deleteCaseAction, starterCasesAction, startEvalAction } from "@/lib/evals/actions";
import type { ChecksT } from "@/lib/evals/checks";
import { evalHistory, listCases, MAX_CASES } from "@/lib/evals/service";
import { fmtDateTime } from "@/lib/format";
import { resolveClient } from "@/lib/queries";
import { can } from "@/lib/rbac";
import { getAgent } from "@/lib/runtime/agents";
import { templateById } from "@/lib/runtime/templates";
import { LiveRefresh } from "../../../runs/[id]/live";

export const dynamic = "force-dynamic";

const BADGE = { passed: "badge-ok", failed: "badge-danger", error: "badge-warn", pending: "" } as const;

function describe(c: ChecksT): string[] {
  return [
    ...c.contains.map((p) => `contains "${p}"`), ...c.not_contains.map((p) => `does not contain "${p}"`),
    ...c.tools_called.map((t) => `uses ${t}`), ...c.tools_not_called.map((t) => `does not use ${t}`),
    ...(c.max_chars ? [`at most ${c.max_chars} characters`] : []), ...(c.max_steps ? [`at most ${c.max_steps} steps`] : []),
    ...(c.rubric ? [`rubric: ${c.rubric}`] : []),
  ];
}

export default async function EvalsPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const { id } = await params;
  const sp = await searchParams;
  const user = await requireUser();
  const client = await resolveClient(user);
  const agent = /^[0-9a-f-]{36}$/i.test(id) ? await getAgent(client.id, id) : null;
  if (!agent) notFound();
  const [cases, { runs, latest }] = await Promise.all([listCases(client.id, id), evalHistory(client.id, id)]);
  const manage = can(user.role, "manage_agents"), start = can(user.role, "run_agents");
  const last = runs[0], running = last?.status === "running";
  const names = new Set(cases.map((c) => c.name));
  const starters = (templateById(agent.template)?.starter_evals ?? []).filter((c) => !names.has(c.name));
  const hidden = <input type="hidden" name="agent_id" value={id} />;

  return (
    <>
      <LiveRefresh active={running} />
      <div className="page-head animate-in delay-75">
        <div><h1>Evaluations</h1><p><Link href={`/agents/${id}`}>{agent.name}</Link> v{agent.version}. Check that a prompt change made things better before you rely on it.</p></div>
        <div className="actions">
          {start && running ? <form action={cancelEvalAction}>{hidden}<input type="hidden" name="eval_id" value={last.id} /><button className="btn btn-ghost" type="submit">Cancel evaluation</button></form> : null}
          {start ? <form action={startEvalAction}>{hidden}<button className="btn btn-primary" type="submit" disabled={running || !cases.length || agent.status !== "active"}>{running ? "Running…" : `Evaluate v${agent.version}`}</button></form> : null}
        </div>
      </div>
      {sp.error ? <div className="notice notice-danger" role="alert">{sp.error}</div> : null}
      {sp.done ? <div className="notice notice-ok" role="status">{sp.done}</div> : null}

      <div className="grid grid-2" style={{ alignItems: "start" }}>
        <section className="card">
          <div className="card-head"><h3>Latest results{last ? ` (v${last.agent_version})` : ""}</h3></div>
          <ul className="stack card-pad">
            {latest.map((r) => (
              <li key={r.id} className="tiny">
                <span className={`badge ${BADGE[r.status]}`}>{r.status}</span> {r.regressed ? <span className="badge badge-danger">passed last time</span> : null}{" "}
                {r.run_id ? <Link href={`/runs/${r.run_id}`}>{r.case_name}</Link> : r.case_name}
                {r.details.map((d, i) => <div key={i} className="faint">{d}</div>)}
              </li>
            ))}
            {!last ? <li className="tiny faint">Not evaluated yet.</li> : null}
          </ul>
          {runs.length > 1 ? (
            <>
              <div className="card-head"><h3>History</h3></div>
              <div className="table-wrap">
                <table className="table compact"><thead><tr><th>Version</th><th>Passed</th><th>When</th></tr></thead>
                  <tbody>{runs.map((r) => <tr key={r.id}><td>v{r.agent_version}</td><td>{r.passed} of {r.total}{r.errored ? ` (${r.errored} not graded)` : ""}</td><td>{fmtDateTime(r.created_at, client)}</td></tr>)}</tbody></table>
              </div>
            </>
          ) : null}
          <p className="card-pad tiny faint">Cases run as dry runs: read-only tools are called for real and everything else is simulated. Model tokens count towards your usage.</p>
        </section>

        <section className="card">
          <div className="card-head"><h3>Cases ({cases.length} of {MAX_CASES})</h3></div>
          <ul className="stack card-pad">
            {cases.map((c) => (
              <li key={c.id} className="row" style={{ justifyContent: "space-between", alignItems: "start", gap: 8 }}>
                <span className="tiny"><strong>{c.name}</strong><br />{c.instruction.slice(0, 160)}<br /><span className="faint">{describe(c.checks).join(" · ")}</span></span>
                {manage ? <form action={deleteCaseAction}>{hidden}<input type="hidden" name="id" value={c.id} /><button className="btn btn-ghost btn-sm" type="submit">Delete</button></form> : null}
              </li>
            ))}
            {!cases.length ? <li className="tiny faint">No cases yet. A case is a task plus what a correct result looks like.</li> : null}
          </ul>
          {manage && starters.length ? <form action={starterCasesAction} className="card-pad">{hidden}<button className="btn btn-ghost" type="submit">Add {starters.length} example {starters.length === 1 ? "case" : "cases"}</button></form> : null}
          {manage ? (
            <form action={addCaseAction} className="card-pad stack">
              {hidden}
              <label className="tiny">Name<input className="input" name="name" required minLength={2} maxLength={80} /></label>
              <label className="tiny">Task<textarea className="input" name="instruction" rows={3} required minLength={3} maxLength={5000} /></label>
              <label className="tiny">Answer must contain (one per line)<textarea className="input" name="contains" rows={2} /></label>
              <label className="tiny">Answer must not contain (one per line)<textarea className="input" name="not_contains" rows={2} /></label>
              {agent.tool_allowlist.length ? (
                <fieldset className="stack"><legend className="tiny">Tools</legend>
                  {agent.tool_allowlist.map((t) => (
                    <span key={t} className="tiny row" style={{ gap: 12 }}><code>{t}</code>
                      <label><input type="checkbox" name="tools_called" value={t} /> must be used</label>
                      <label><input type="checkbox" name="tools_not_called" value={t} /> must not be used</label></span>
                  ))}
                </fieldset>
              ) : null}
              <div className="row" style={{ gap: 8 }}>
                <label className="tiny">Max characters<input className="input" type="number" name="max_chars" min={1} max={100000} /></label>
                <label className="tiny">Max steps<input className="input" type="number" name="max_steps" min={1} max={200} /></label>
              </div>
              <label className="tiny">Rubric, graded by a model (optional)<textarea className="input" name="rubric" rows={2} maxLength={1000} placeholder="The answer is polite and offers one next step." /></label>
              <button className="btn btn-primary" type="submit" disabled={cases.length >= MAX_CASES}>Add case</button>
            </form>
          ) : null}
        </section>
      </div>
    </>
  );
}
