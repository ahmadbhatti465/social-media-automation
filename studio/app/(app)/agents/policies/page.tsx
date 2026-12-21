import Link from "next/link";
import { redirect } from "next/navigation";

import { requireUser } from "@/lib/auth";
import { resolveClient } from "@/lib/queries";
import { can } from "@/lib/rbac";
import { savePolicyAction } from "@/lib/runtime/actions";
import { listAgents } from "@/lib/runtime/agents";
import { getPolicy } from "@/lib/runtime/policies";

export const dynamic = "force-dynamic";

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export default async function PoliciesPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const user = await requireUser();
  if (!can(user.role, "manage_policy")) redirect("/agents");
  const client = await resolveClient(user);
  const sp = await searchParams;
  const agents = await listAgents(client.id);
  const agentId = agents.some((a) => a.id === sp.agent) ? sp.agent! : null;
  const stored = await getPolicy(client.id, agentId);
  const r = stored?.rules;
  const win = r?.time_window;

  return (
    <>
      <div className="page-head animate-in delay-75">
        <div>
          <h1>Guardrails</h1>
          <p>Policies can only <strong>restrict</strong> what an agent&apos;s autonomy already allows. The workspace policy applies to every agent; an agent policy adds to it (strictest rule wins).</p>
        </div>
        <Link className="btn btn-ghost" href="/agents">Back to agents</Link>
      </div>
      {sp.error ? <div className="notice notice-danger" role="alert">{sp.error}</div> : null}
      {sp.saved ? <div className="notice">Policy saved (v{stored?.version ?? 1}).</div> : null}

      <nav className="row" style={{ gap: 8, flexWrap: "wrap", marginBottom: 12 }}>
        <Link className={`btn ${agentId ? "btn-ghost" : ""}`} href="/agents/policies">Workspace default</Link>
        {agents.map((a) => <Link key={a.id} className={`btn ${agentId === a.id ? "" : "btn-ghost"}`} href={`/agents/policies?agent=${a.id}`}>{a.name}</Link>)}
      </nav>

      <form action={savePolicyAction} className="card card-pad stack">
        <input type="hidden" name="agent_id" value={agentId ?? ""} />
        <h3>{agentId ? "Agent policy" : "Workspace policy"}</h3>

        <fieldset className="stack"><legend className="tiny">Always require approval for these risk tiers</legend>
          <span className="row" style={{ gap: 12 }}>{["LOW", "MEDIUM", "HIGH"].map((t) => <label key={t} className="tiny"><input type="checkbox" name="tiers" value={t} defaultChecked={r?.require_approval_tiers.includes(t as "LOW")} /> {t}</label>)}</span>
        </fieldset>

        <label className="tiny stack">Per-tool rules (JSON). Effects: <code>allow</code>, <code>require_approval</code>, <code>deny</code>; optional <code>max_per_run</code>, <code>max_per_day</code>.
          <textarea className="input" name="tools" rows={5} defaultValue={JSON.stringify(r?.tools ?? {}, null, 2)} spellCheck={false} />
        </label>

        <fieldset className="stack"><legend className="tiny">Approvals</legend>
          <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
            <label className="tiny">Who can approve <select className="input" name="required_role" defaultValue={r?.approvals.required_role ?? "approver"}><option value="approver">Approver or higher</option><option value="admin">Admin or higher</option><option value="owner">Owner only</option></select></label>
            <label className="tiny">Expire after (hours) <input className="input" type="number" name="ttl_hours" min={1} max={168} defaultValue={r?.approvals.ttl_hours} /></label>
            <label className="tiny">Escalate after (hours) <input className="input" type="number" name="escalate_after_hours" min={1} max={168} defaultValue={r?.approvals.escalate_after_hours} /></label>
          </div>
          <label className="tiny"><input type="checkbox" name="no_self_approval" defaultChecked={r?.approvals.no_self_approval} /> The person who started a run can&apos;t approve its actions</label>
        </fieldset>

        <fieldset className="stack"><legend className="tiny">Spend (USD)</legend>
          <div className="row" style={{ gap: 8 }}>
            <label className="tiny">Per run <input className="input" type="number" step="0.01" min={0.01} name="max_run_usd" defaultValue={r?.max_run_usd} /></label>
            <label className="tiny">Per day <input className="input" type="number" step="0.01" min={0.01} name="max_day_usd" defaultValue={r?.max_day_usd} /></label>
          </div>
        </fieldset>

        <fieldset className="stack"><legend className="tiny">Time window for non-read actions</legend>
          <label className="tiny"><input type="checkbox" name="window_on" defaultChecked={!!win} /> Only act automatically inside this window</label>
          <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
            <input className="input" name="tz" defaultValue={win?.tz ?? "UTC"} placeholder="Time zone (e.g. America/Chicago)" />
            <input className="input" type="time" name="start" defaultValue={win?.start ?? "09:00"} />
            <input className="input" type="time" name="end" defaultValue={win?.end ?? "17:00"} />
            <select className="input" name="outside" defaultValue={win?.outside ?? "require_approval"}><option value="require_approval">Outside: ask a human</option><option value="deny">Outside: deny</option></select>
          </div>
          <span className="row" style={{ gap: 10 }}>{DAYS.map((d, i) => <label key={d} className="tiny"><input type="checkbox" name="days" value={i} defaultChecked={(win?.days ?? [1, 2, 3, 4, 5]).includes(i)} /> {d}</label>)}</span>
        </fieldset>

        <fieldset className="stack"><legend className="tiny">Data safety</legend>
          <label className="tiny"><input type="checkbox" name="redact_pii" defaultChecked={r?.redact_pii} /> Redact emails, phone numbers, SSNs and card numbers from tool results, logs and answers</label>
          <label className="tiny">Prompt-injection screening of tool output
            <select className="input" name="injection" defaultValue={r?.injection ?? "flag"}><option value="off">Off</option><option value="flag">Flag (label, then require approval for risky actions)</option><option value="block">Block (withhold the output)</option></select>
          </label>
        </fieldset>

        <fieldset className="stack"><legend className="tiny">Final-answer rules (one automatic revision, then the run fails)</legend>
          <input className="input" name="banned" defaultValue={r?.output_rules?.banned_phrases.join(", ")} placeholder="Banned phrases, comma-separated" />
          <input className="input" name="must_include" defaultValue={r?.output_rules?.must_include.join(", ")} placeholder="Must include, comma-separated" />
          <input className="input" type="number" name="max_chars" min={50} defaultValue={r?.output_rules?.max_chars} placeholder="Max characters" />
        </fieldset>

        <label className="tiny"><input type="checkbox" name="enabled" value="on" defaultChecked={stored?.enabled ?? true} /> Policy enabled</label>
        <button className="btn" type="submit">Save policy</button>
      </form>
    </>
  );
}
