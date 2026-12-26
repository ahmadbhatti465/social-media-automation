import { redirect } from "next/navigation";

import { requireUser } from "@/lib/auth";
import { APP_NAME } from "@/lib/brand";
import { many } from "@/lib/db";
import { openPortalAction, setCallsAction, startCheckoutAction } from "@/lib/billing/actions";
import { CALLS, callsOnSale, perCreditText, pricesIn, priceText } from "@/lib/billing/prices";
import { trialDays } from "@/lib/billing/pricing";
import { getBillingState, billingEnforced, type PlanRow } from "@/lib/billing/entitlements";
import { stripeConfigured } from "@/lib/billing/stripe";
import { fmtDate, fmtDateTime } from "@/lib/format";
import { resolveClient } from "@/lib/queries";
import { can } from "@/lib/rbac";
import { withTenant } from "@/lib/tenant";

export const dynamic = "force-dynamic";

export default async function BillingPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const user = await requireUser();
  if (!can(user.role, "manage_billing")) redirect("/settings");
  const client = await resolveClient(user);
  const sp = await searchParams;
  if (client.managed) {
    return (
      <>
        <div className="page-head animate-in delay-75"><div><h1>Billing</h1><p>{APP_NAME} runs this workspace for you.</p></div></div>
        {sp.error ? <div className="notice notice-danger" role="alert">{sp.error}</div> : null}
        <section className="card card-pad"><p>Your service is invoiced directly, so there is nothing to pay or choose here. Questions about an invoice? Reply to the email it came with.</p></section>
      </>
    );
  }
  const [state, plans, events] = await Promise.all([
    getBillingState(client.id),
    many<PlanRow>(`SELECT * FROM plans WHERE active ORDER BY sort`),
    withTenant(client.id, async (db) => (await db.query<{ id: string; event_kind: string; credits: number; overage_credits: number; created_at: string }>(
      `SELECT id, event_kind, credits::float, overage_credits::float, created_at FROM billable_events WHERE client_id=$1 ORDER BY created_at DESC LIMIT 25`, [client.id])).rows),
  ]);
  // Someone who already pays sees the currency they pay in; it cannot change during a subscription.
  const [{ currency, byCode }, onSale] = await Promise.all([pricesIn(state.currency || client.currency), callsOnSale()]);
  const money = (cents: number) => priceText(cents, currency, client.country);
  const trial = state.hadSubscription || state.subStatus ? 0 : trialDays();
  const calls = byCode.get(CALLS);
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
            <p className="tiny">Period: {fmtDate(state.period.start, client)} → {fmtDate(state.period.end, client)}</p>
            <div>
              <div className="row" style={{ justifyContent: "space-between" }}>
                <strong>{Math.round(state.usedCredits).toLocaleString()} / {included.toLocaleString()} credits</strong>
                <span className="tiny faint">{pct}%</span>
              </div>
              <progress value={pct} max={100} aria-label="Credits used" />
              {state.overageCredits > 0 ? <p className="tiny">Overage this period: {Math.round(state.overageCredits).toLocaleString()} credits at {perCreditText(byCode.get(state.plan.code)?.overage_cents ?? state.plan.overage_cents_per_credit, currency, client.country)} each.</p> : null}
              {state.capped ? <p className="tiny faint">{state.subStatus === "trialing" ? "During the trial, work stops at the included credits, so you are never charged extra." : "This plan stops at its included credits."}</p> : null}
            </div>
            {state.stripeCustomerId ? <form action={openPortalAction}><button className="btn btn-ghost" type="submit">Manage payment &amp; invoices</button></form> : null}
          </div>
        </section>

        <section className="card">
          <div className="card-head"><h3>Plans</h3></div>
          <ul className="stack card-pad">
            {plans.map((p) => {
              const price = byCode.get(p.code);
              return (
                <li key={p.code} className="row" style={{ justifyContent: "space-between", gap: 8 }}>
                  <span><strong>{p.name}</strong> <small className="tiny faint">{price ? `${money(price.monthly_cents)} a month` : "No cost"} · {p.included_credits.toLocaleString()} credits{p.hard_cap || !price ? ", then it stops" : `, then ${perCreditText(price.overage_cents, currency, client.country)} each`}</small></span>
                  {p.code === state.plan.code ? <span className="badge">current</span> : p.code === "free" ? null : (
                    <form action={startCheckoutAction}><input type="hidden" name="plan" value={p.code} /><button className="btn" type="submit">{trial && stripeConfigured() ? `Try ${trial} days free` : p.monthly_price_cents > state.plan.monthly_price_cents ? "Upgrade" : "Switch"}</button></form>
                  )}
                </li>
              );
            })}
            {calls ? (
              <li className="row" style={{ justifyContent: "space-between", gap: 8, borderTop: "1px solid var(--edge)", paddingTop: 14 }}>
                <span><strong>Calls and texts</strong> <small className="tiny faint">add-on · {money(calls.monthly_cents)} a month, plus credits for each minute and text</small></span>
                {!onSale ? <span className="badge">not on sale yet</span> : state.plan.code === "free" ? <span className="tiny faint">Needs a paid plan</span> : (
                  <form action={setCallsAction}><input type="hidden" name="on" value={state.callsAddon ? "0" : "1"} /><button className="btn" type="submit">{state.callsAddon ? "Remove" : "Add"}</button></form>
                )}
              </li>
            ) : null}
          </ul>
          <p className="tiny faint card-pad" style={{ paddingTop: 0 }}>Prices in {currency}, before tax. Changing plan charges or credits the difference for the rest of the month. {trial && stripeConfigured() ? `The first ${trial} days are free; your card is charged after that unless you cancel.` : ""}</p>
        </section>
      </div>

      <section className="card section-top">
        <div className="card-head"><h3>Recent billable activity</h3></div>
        <ul className="stack card-pad">
          {events.map((e) => (
            <li key={e.id} className="tiny row" style={{ justifyContent: "space-between" }}>
              <span><code>{e.event_kind}</code></span>
              <span>{e.credits.toFixed(2)} credits{e.overage_credits > 0 ? ` (${e.overage_credits.toFixed(2)} overage)` : ""} · <span className="faint">{fmtDateTime(e.created_at, client)}</span></span>
            </li>
          ))}
          {events.length === 0 ? <li className="tiny faint">No usage yet this period.</li> : null}
        </ul>
      </section>
    </>
  );
}
