import { redirect } from "next/navigation";

import { requireUser } from "@/lib/auth";
import { many } from "@/lib/db";
import { openPortalAction, startCheckoutAction } from "@/lib/billing/actions";
import { getBillingState, billingEnforced, type PlanRow } from "@/lib/billing/entitlements";
import { stripeConfigured } from "@/lib/billing/stripe";
import { fmtTime } from "@/lib/format";
import { resolveClient } from "@/lib/queries";
import { can } from "@/lib/rbac";
import { withTenant } from "@/lib/tenant";

export const dynamic = "force-dynamic";

const usd = (cents: number) => `$${(cents / 100).toLocaleString()}`;

export default async function BillingPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const user = await requireUser();
  if (!can(user.role, "manage_billing")) redirect("/settings");
  const client = await resolveClient(user);
  const sp = await searchParams;
  const [state, plans, events] = await Promise.all([
    getBillingState(client.id),
    many<PlanRow>(`SELECT * FROM plans WHERE active ORDER BY sort`),
    withTenant(client.id, async (db) => (await db.query<{ id: string; event_kind: string; credits: number; overage_credits: number; created_at: string }>(
      `SELECT id, event_kind, credits::float, overage_credits::float, created_at FROM billable_events WHERE client_id=$1 ORDER BY created_at DESC LIMIT 25`, [client.id])).rows),
  ]);
  const included = state.plan.included_credits;
  const pct = included ? Math.min(100, Math.round((state.usedCredits / included) * 100)) : 0;

  return (
    <>
      <div className="page-head animate-in delay-75">
        <div><h1>Billing &amp; usage</h1><p>Your plan, credits used this period, and what each agent action costs.</p></div>
      </div>
      {sp.error ? <div className="notice notice-danger" role="alert">{sp.error}</div> : null}
      {sp.checkout === "success" ? <div className="notice">Plan updated.</div> : null}
      {!billingEnforced() ? <div className="notice">Billing enforcement is off for this install.</div> : null}
      {!state.access.canRun ? <div className="notice notice-danger" role="alert">{state.access.reason}</div> : null}
      {!stripeConfigured() ? <p className="tiny faint">Stripe is not configured — plan changes are simulated (development only).</p> : null}

      <div className="grid grid-2" style={{ alignItems: "start" }}>
        <section className="card">
          <div className="card-head"><h3>Current plan: {state.plan.name}</h3></div>
          <div className="card-pad stack">
            <p className="tiny">Status: <strong>{state.subStatus ?? "free tier"}</strong>{state.cancelAtPeriodEnd ? " · cancels at period end" : ""}</p>
            <p className="tiny">Period: {fmtTime(state.period.start.toISOString(), client)} → {fmtTime(state.period.end.toISOString(), client)}</p>
            <div>
              <div className="row" style={{ justifyContent: "space-between" }}>
                <strong>{Math.round(state.usedCredits).toLocaleString()} / {included.toLocaleString()} credits</strong>
                <span className="tiny faint">{pct}%</span>
              </div>
              <progress value={pct} max={100} aria-label="Credits used" />
              {state.overageCredits > 0 ? <p className="tiny">Overage this period: {Math.round(state.overageCredits).toLocaleString()} credits at {state.plan.overage_cents_per_credit}¢ each.</p> : null}
              {state.plan.hard_cap ? <p className="tiny faint">This plan stops at its included credits.</p> : null}
            </div>
            {state.stripeCustomerId ? <form action={openPortalAction}><button className="btn btn-ghost" type="submit">Manage payment &amp; invoices</button></form> : null}
          </div>
        </section>

        <section className="card">
          <div className="card-head"><h3>Plans</h3></div>
          <ul className="stack card-pad">
            {plans.map((p) => (
              <li key={p.code} className="row" style={{ justifyContent: "space-between", gap: 8 }}>
                <span><strong>{p.name}</strong> <small className="tiny faint">{usd(p.monthly_price_cents)}/mo · {p.included_credits.toLocaleString()} credits{p.hard_cap ? " (hard cap)" : ` · then ${p.overage_cents_per_credit}¢`}</small></span>
                {p.code === state.plan.code ? <span className="badge">current</span> : p.code === "free" ? null : (
                  <form action={startCheckoutAction}><input type="hidden" name="plan" value={p.code} /><button className="btn" type="submit">{p.monthly_price_cents > state.plan.monthly_price_cents ? "Upgrade" : "Switch"}</button></form>
                )}
              </li>
            ))}
          </ul>
        </section>
      </div>

      <section className="card section-top">
        <div className="card-head"><h3>Recent billable activity</h3></div>
        <ul className="stack card-pad">
          {events.map((e) => (
            <li key={e.id} className="tiny row" style={{ justifyContent: "space-between" }}>
              <span><code>{e.event_kind}</code></span>
              <span>{e.credits.toFixed(2)} credits{e.overage_credits > 0 ? ` (${e.overage_credits.toFixed(2)} overage)` : ""} · <span className="faint">{fmtTime(e.created_at, client)}</span></span>
            </li>
          ))}
          {events.length === 0 ? <li className="tiny faint">No usage yet this period.</li> : null}
        </ul>
      </section>
    </>
  );
}
