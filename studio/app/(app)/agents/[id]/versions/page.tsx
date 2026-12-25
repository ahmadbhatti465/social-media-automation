import Link from "next/link";
import { notFound } from "next/navigation";

import { requireUser } from "@/lib/auth";
import { restoreVersionAction } from "@/lib/evals/actions";
import { fmtDateTime } from "@/lib/format";
import { resolveClient } from "@/lib/queries";
import { can } from "@/lib/rbac";
import { getAgent, listVersions, type AgentVersion } from "@/lib/runtime/agents";

export const dynamic = "force-dynamic";

const FIELDS: [keyof AgentVersion["snapshot"], string][] = [
  ["name", "name"], ["description", "description"], ["system_prompt", "instructions"], ["tool_allowlist", "tools"], ["outcome_tools", "billable outcomes"],
  ["autonomy", "autonomy"], ["max_steps", "step limit"], ["max_cost_usd", "cost limit"],
];
const changed = (now: AgentVersion, before?: AgentVersion) =>
  before ? FIELDS.filter(([k]) => JSON.stringify(now.snapshot[k]) !== JSON.stringify(before.snapshot[k])).map(([, label]) => label) : [];

export default async function VersionsPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const { id } = await params;
  const sp = await searchParams;
  const user = await requireUser();
  const client = await resolveClient(user);
  const agent = /^[0-9a-f-]{36}$/i.test(id) ? await getAgent(client.id, id) : null;
  if (!agent) notFound();
  const versions = await listVersions(client.id, id);
  return (
    <>
      <div className="page-head animate-in delay-75"><div><h1>Versions</h1><p><Link href={`/agents/${id}`}>{agent.name}</Link>. Every saved change, and how its live runs went.</p></div></div>
      {sp.error ? <div className="notice notice-danger" role="alert">{sp.error}</div> : null}
      {sp.done ? <div className="notice notice-ok" role="status">{sp.done}</div> : null}
      <section className="card">
        <ul className="stack card-pad">
          {versions.map((v, i) => {
            const diff = changed(v, versions[i + 1]);
            return (
              <li key={v.version} className="stack">
                <div className="row" style={{ justifyContent: "space-between" }}>
                  <span><strong>v{v.version}</strong> {v.version === agent.version ? <span className="badge badge-accent">current</span> : null}{" "}
                    <small className="tiny faint">{fmtDateTime(v.created_at, client)}{v.author ? ` · ${v.author}` : ""}{diff.length ? ` · changed ${diff.join(", ")}` : ""} · {v.runs ? `${v.succeeded} of ${v.runs} live runs succeeded` : "no live runs"}</small></span>
                  {v.version !== agent.version && can(user.role, "manage_agents") ? <form action={restoreVersionAction}><input type="hidden" name="agent_id" value={id} /><input type="hidden" name="version" value={v.version} /><button className="btn btn-ghost btn-sm" type="submit">Restore</button></form> : null}
                </div>
                <details className="tiny"><summary>Instructions</summary><pre style={{ whiteSpace: "pre-wrap" }}>{v.snapshot.system_prompt || "(none)"}</pre>
                  <p className="faint">Tools: {v.snapshot.tool_allowlist.join(", ") || "none"} · {v.snapshot.autonomy} · up to {v.snapshot.max_steps} steps · up to ${v.snapshot.max_cost_usd}</p></details>
              </li>
            );
          })}
          {!versions.length ? <li className="tiny faint">No saved versions.</li> : null}
        </ul>
      </section>
    </>
  );
}
