import Link from "next/link";
import { redirect } from "next/navigation";

import { requireUser } from "@/lib/auth";
import { getOnboarding, type StepId } from "@/lib/onboarding";
import { dismissOnboardingAction, firstAgentAction, firstPolicyAction, firstRunAction, nameWorkspaceAction } from "@/lib/onboarding-actions";
import { packFor } from "@/lib/industries";
import { resolveClient } from "@/lib/queries";
import { can } from "@/lib/rbac";
import { TEMPLATES } from "@/lib/runtime/templates";

export const dynamic = "force-dynamic";

export default async function OnboardingPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const user = await requireUser();
  if (!can(user.role, "manage_agents")) redirect("/agents");
  const client = await resolveClient(user);
  const o = await getOnboarding(client.id);
  const sp = await searchParams;
  const next = o.steps.find((s) => !s.done && !s.optional)?.id ?? o.steps.find((s) => !s.done)?.id;

  const { labels } = packFor(client.industry);

  const body: Record<StepId, React.ReactNode> = {
    workspace: (
      <form action={nameWorkspaceAction} className="stack">
        <label className="tiny">{labels.name}<input className="input" name="name" defaultValue={client.name} required minLength={2} maxLength={80} /></label>
        <label className="tiny">{labels.company} (optional)<input className="input" name="company" defaultValue={client.brokerage} maxLength={120} /></label>
        <label className="tiny">{labels.city}<input className="input" name="city" defaultValue={client.brand_json?.city ?? ""} maxLength={80} autoComplete="address-level2" /></label>
        <label className="tiny">Time zone<select className="input" name="timezone" defaultValue={client.timezone}>{[...new Set([client.timezone, "UTC", ...Intl.supportedValuesOf("timeZone")])].map((z) => <option key={z}>{z}</option>)}</select></label>
        <button className="btn btn-primary" type="submit">Save</button>
      </form>
    ),
    agent: (
      <form action={firstAgentAction} className="stack">
        {TEMPLATES.filter((t) => !t.workflowHref).map((t, i) => (
          <label key={t.id} className="tiny"><input type="radio" name="template" value={t.id} defaultChecked={i === 0} /> <strong>{t.name}</strong>. {t.description}</label>
        ))}
        <label className="tiny">Name (optional)<input className="input" name="name" maxLength={60} placeholder="Uses the template's name" /></label>
        <p className="tiny faint">It starts in manual mode: a person approves every action that isn&apos;t read-only.</p>
        <button className="btn btn-primary" type="submit">Create agent</button>
      </form>
    ),
    test: o.agentId ? (
      <form action={firstRunAction} className="stack">
        <input type="hidden" name="agent_id" value={o.agentId} />
        <label className="tiny">Task<textarea className="input" name="instruction" rows={3} required minLength={3} maxLength={10000} defaultValue="Tell me the current date and time, and list what you can help with." /></label>
        <p className="tiny faint">This is a dry run: anything that would change something is simulated, and it isn&apos;t billed as a task.</p>
        <button className="btn btn-primary" type="submit">Start dry run</button>
      </form>
    ) : <p className="tiny faint">Create an agent first.</p>,
    guardrails: (
      <form action={firstPolicyAction} className="stack">
        <label className="tiny">Most to spend on AI models per day, all agents together (USD)<input className="input" type="number" name="max_day_usd" min={1} max={100000} step={1} defaultValue={10} required /></label>
        <label className="tiny">Who can approve risky actions<select className="input" name="required_role" defaultValue="approver"><option value="approver">Approvers and above</option><option value="admin">Admins and owners</option><option value="owner">Owners only</option></select></label>
        <label className="tiny"><input type="checkbox" name="redact_pii" /> Hide emails, phone numbers and card numbers in tool results. Agents then can&apos;t use them either.</label>
        <button className="btn btn-primary" type="submit">Set limits</button>
      </form>
    ),
    team: <p className="tiny">Approvals work best with a second person. <Link href="/settings/members">Invite a teammate</Link></p>,
    plan: can(user.role, "manage_billing") ? <p className="tiny">You&apos;re on the Free plan. <Link href="/settings/billing">Compare plans</Link></p> : <p className="tiny faint">The workspace owner chooses the plan.</p>,
  };

  return (
    <>
      <div className="page-head animate-in delay-75">
        <div><h1>{o.complete ? "You're set up" : "Get started"}</h1><p>{o.complete ? "Your agents are ready to work." : `${o.remaining} ${o.remaining === 1 ? "step" : "steps"} left.`}</p></div>
        {o.complete ? <Link className="btn btn-primary" href="/agents">Go to agents</Link> : <form action={dismissOnboardingAction}><button className="btn btn-ghost" type="submit">Skip setup</button></form>}
      </div>
      {sp.error ? <div className="notice notice-danger" role="alert">{sp.error}</div> : null}
      <section className="card">
        <ol className="stack card-pad">
          {o.steps.map((s, i) => (
            <li key={s.id}>
              {s.done ? <p>{i + 1}. {s.title} <span className="badge badge-ok">done</span></p> : (
                <details open={s.id === next}><summary>{i + 1}. <strong>{s.title}</strong> {s.optional ? <span className="badge">optional</span> : null}</summary><div style={{ padding: "12px 0 4px", maxWidth: 560 }}>{body[s.id]}</div></details>
              )}
            </li>
          ))}
        </ol>
      </section>
    </>
  );
}
