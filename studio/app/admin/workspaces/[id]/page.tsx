import Link from "next/link";
import { notFound } from "next/navigation";

import { fmtDateTime, titleCase } from "@/lib/format";
import { assignChannelAction, removeChannelAction, requeueRunAction, startSupportAction, suspendAction } from "@/lib/platform/actions";
import { assignedChannels, channelChoices } from "@/lib/platform/channels";
import { getWorkspace } from "@/lib/platform/admin";
import { requireOperator } from "@/lib/platform/guard";
import { SUPPORT_MINUTES } from "@/lib/platform/support";
import { Notice } from "../../notice";

export const dynamic = "force-dynamic";

const of = (used: number, limit: number) => `${used.toLocaleString()} of ${limit >= Number.MAX_SAFE_INTEGER ? "unlimited" : limit.toLocaleString()}`;

export default async function WorkspacePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const op = await requireOperator();
  const { id } = await params;
  const w = await getWorkspace(id);
  if (!w) notFound();
  const sp = await searchParams;
  const mine = await assignedChannels(id);
  // Asked only on request: each look at Postiz uses up part of its hourly allowance.
  const asked = sp.channels === "1" && op.level === "admin";
  const found = asked ? await channelChoices().then((list) => ({ list, error: "" }), (e) => ({ list: [], error: (e as Error).message })) : null;
  const suspended = w.client.status !== "active";
  const hidden = <input type="hidden" name="client_id" value={id} />;
  const u = w.capacity.usage, l = w.capacity.limits;
  return (
    <>
      <div className="page-head"><div><h1>{w.client.name} {suspended ? <span className="badge badge-danger">{w.client.status === "paused" ? "suspended" : w.client.status}</span> : null}</h1><p className="tiny"><code>{id}</code> · created {fmtDateTime(w.client.created_at)}</p></div></div>
      <Notice sp={sp} />
      {!w.billing.access.canRun ? <div className="notice notice-warn">Agents can&apos;t run: {w.billing.access.reason}</div> : null}
      {w.halt.halted ? <div className="notice notice-warn">The customer halted all agents{w.halt.reason ? `: ${w.halt.reason}` : "."}</div> : null}

      <div className="grid grid-2" style={{ alignItems: "start" }}>
        <section className="card"><div className="card-head"><h3>Plan and usage</h3></div>
          <ul className="stack card-pad tiny">
            <li>Plan: <strong>{w.billing.plan.name}</strong>{w.billing.subStatus ? ` (${w.billing.subStatus})` : ""}</li>
            <li>Credits this period: {of(Math.round(w.billing.usedCredits), w.billing.plan.included_credits)}</li>
            <li>Runs this period: {of(u.runsThisPeriod, l.runs_per_month)}</li><li>Running now: {of(u.executing, l.concurrent_runs)}</li><li>Agents: {of(u.agents, l.agents)}</li>
          </ul>
          <div className="card-head"><h3>Members</h3></div>
          <ul className="stack card-pad tiny">{w.members.map((m) => <li key={m.email}>{m.email} <span className="faint">{m.role} · {m.last_login_at ? `last sign-in ${fmtDateTime(m.last_login_at)}` : "never signed in"}</span></li>)}</ul>
        </section>

        <section className="card"><div className="card-head"><h3>View as this customer</h3></div>
          <form action={startSupportAction} className="card-pad stack">{hidden}
            <p className="tiny">Opens their workspace read-only for {SUPPORT_MINUTES} minutes. They see the session and your reason in their audit log.</p>
            <input className="input" name="reason" required minLength={5} maxLength={300} placeholder="Reason, e.g. ticket 1234: run stuck" aria-label="Reason" />
            <button className="btn btn-primary" type="submit">Start support session</button>
          </form>
          {w.sessions.length ? <ul className="stack card-pad tiny">{w.sessions.map((s) => <li key={s.id} className="faint">{fmtDateTime(s.created_at)} · {s.email} · {s.reason}</li>)}</ul> : null}
          {op.level === "admin" ? (
            <><div className="card-head"><h3>{suspended ? "Reactivate" : "Suspend"}</h3></div>
              <form action={suspendAction} className="card-pad stack">{hidden}<input type="hidden" name="suspend" value={suspended ? "0" : "1"} />
                <p className="tiny">{suspended ? "Agent work and API access resume." : "Stops all agent work and API access. People can still sign in, and nothing is deleted."}</p>
                <input className="input" name="reason" required minLength={5} maxLength={300} placeholder="Reason (the customer can see it)" aria-label="Reason" />
                <button className={`btn ${suspended ? "" : "btn-danger"}`} type="submit">{suspended ? "Reactivate workspace" : "Suspend workspace"}</button></form></>
          ) : null}
        </section>

        <section className="card" id="channels"><div className="card-head"><h3>Publishing channels</h3></div>
          <div className="card-pad stack">
            <ul className="stack tiny">
              {mine.map((a) => (
                <li key={a.platform} className="row" style={{ justifyContent: "space-between", gap: 8 }}>
                  <span><strong>{titleCase(a.platform)}</strong> {a.handle} {a.problem ? <span className="badge badge-danger">{a.problem}</span> : <span className="badge badge-ok">connected</span>}</span>
                  {op.level === "admin" ? <form action={removeChannelAction}>{hidden}<input type="hidden" name="platform" value={a.platform} /><button className="btn btn-ghost btn-sm" type="submit">Remove</button></form> : null}
                </li>
              ))}
              {!mine.length ? <li className="faint">None through Postiz yet. Accounts the customer connected directly are in their Command Center.</li> : null}
            </ul>
            {found?.error ? <p className="tiny danger-text" role="alert">{found.error}</p> : null}
            {found && !found.error ? <p className="tiny" role="status">Postiz answered. {found.list.length} {found.list.length === 1 ? "channel" : "channels"} connected there.</p> : null}
            {found?.list.some((c) => !c.takenBy && c.platform) ? (
              <form action={assignChannelAction} className="row" style={{ gap: 8, flexWrap: "wrap" }}>{hidden}
                <select className="select" name="channel" required aria-label="Channel" defaultValue="" style={{ flex: 1, minWidth: 200 }}>
                  <option value="" disabled>Choose a channel that belongs to {w.client.name}</option>
                  {found.list.filter((c) => !c.takenBy && c.platform).map((c) => <option key={c.id} value={c.id}>{titleCase(c.platform!)}: {c.name}{c.handle ? ` (${c.handle})` : ""}{c.problem ? `, ${c.problem.toLowerCase()}` : ""}</option>)}
                </select>
                <button className="btn btn-primary" type="submit">Connect</button>
              </form>
            ) : found && !found.error ? <p className="tiny faint">No free channel. Add the client&apos;s account in Postiz first.</p> : null}
            {op.level === "admin" ? <p><Link className="btn btn-sm" href={`/admin/workspaces/${id}?channels=1#channels`} prefetch={false}>{found ? "Check again" : "Test Postiz and show channels"}</Link></p> : null}
          </div>
        </section>

        <section className="card"><div className="card-head"><h3>Open runs</h3></div>
          <ul className="stack card-pad tiny">
            {w.openRuns.map((r) => (
              <li key={r.id} className="row" style={{ justifyContent: "space-between", gap: 8 }}>
                <span>{r.agent} <span className="badge">{r.status.replace("_", " ").toLowerCase()}</span>{r.locked ? <span className="badge badge-accent">working</span> : null}<br /><span className="faint">started {fmtDateTime(r.created_at)}{r.last_step ? ` · last step ${fmtDateTime(r.last_step)}` : " · no steps yet"}{r.last_message ? ` · ${r.last_message}` : ""}</span></span>
                {op.level === "admin" && r.status !== "AWAITING_APPROVAL" ? <form action={requeueRunAction}>{hidden}<input type="hidden" name="run_id" value={r.id} /><button className="btn btn-ghost btn-sm" type="submit">Requeue</button></form> : null}
              </li>
            ))}
            {!w.openRuns.length ? <li className="faint">None.</li> : null}
          </ul>
          <div className="card-head"><h3>Recent failed runs</h3></div>
          <ul className="stack card-pad tiny">{w.failedRuns.map((r) => <li key={r.id}>{r.agent}: {r.error} <span className="faint">{r.finished_at ? fmtDateTime(r.finished_at) : ""}</span></li>)}{!w.failedRuns.length ? <li className="faint">None.</li> : null}</ul>
        </section>

        <section className="card"><div className="card-head"><h3>Open errors</h3></div>
          <ul className="stack card-pad tiny">{w.errors.map((e) => <li key={e.fingerprint}><Link href={`/admin/errors/${e.fingerprint}`}>{e.name}: {e.message.slice(0, 120)}</Link> <span className="faint">{e.n}× · {e.location}</span></li>)}{!w.errors.length ? <li className="faint">None.</li> : null}</ul>
          <div className="card-head"><h3>Webhooks, last 7 days</h3></div>
          <ul className="stack card-pad tiny">{w.webhooks.map((h, i) => <li key={i}><code>{new URL(h.url).host}</code> {h.enabled ? "" : "(disabled)"} <span className="faint">{h.failed} failed · {h.pending} waiting</span></li>)}{!w.webhooks.length ? <li className="faint">No endpoints.</li> : null}</ul>
        </section>
      </div>
    </>
  );
}
