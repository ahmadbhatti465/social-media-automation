import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";

import { APP_NAME } from "@/lib/brand";
import type { PlanRow } from "@/lib/billing/entitlements";
import { CALLS, callsOnSale, perCreditText, pricesIn, priceText, soldCurrencies } from "@/lib/billing/prices";
import { creditsPerUnit, trialDays, type PriceRow } from "@/lib/billing/pricing";
import { many } from "@/lib/db";
import { countryOf, guessPlace } from "@/lib/locale";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: `Prices | ${APP_NAME}`, description: "One monthly price, credits included. Start free, no card needed." };

export default async function PricingPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const country = guessPlace((await headers()).get("accept-language")).country || "US";
  const [plans, book, onSale, sold] = await Promise.all([
    many<PlanRow>(`SELECT * FROM plans WHERE active ORDER BY sort`),
    many<PriceRow>(`SELECT plan, event_kind, credits_per_unit::float FROM price_book`),
    callsOnSale(), soldCurrencies(),
  ]);
  const { currency, byCode } = await pricesIn((sp.currency || countryOf(country)?.currency || "USD").toUpperCase());
  const money = (cents: number) => priceText(cents, currency, country);
  const cost = (kind: string) => creditsPerUnit(kind, "*", book);
  const perPost = cost("outcome.post_published");
  const calls = byCode.get(CALLS);
  const credits = (n: number) => `${n} ${n === 1 ? "credit" : "credits"}`;

  return (
    <>
      <section className="site-title">
        <h1>One monthly price. Credits included.</h1>
        <p className="site-lead">Start on the free plan without a card. Paid plans begin with {trialDays()} free days, and a trial can never cost you extra.</p>
        <form className="row" style={{ gap: 8 }}>
          <label className="small" htmlFor="currency">Currency</label>
          <select id="currency" name="currency" className="select" defaultValue={currency} style={{ width: "auto" }}>{sold.map((c) => <option key={c}>{c}</option>)}</select>
          <button className="btn btn-sm" type="submit">Show</button>
        </form>
      </section>
      <section className="site-plans">
        {plans.map((p) => {
          const price = byCode.get(p.code);
          return (
            <article key={p.code} className="card card-pad">
              <h2>{p.name}</h2>
              <p className="site-price"><b>{money(price?.monthly_cents ?? 0)}</b> <span className="muted small">{price ? "a month, plus tax" : ""}</span></p>
              <ul>
                <li>{p.included_credits.toLocaleString("en")} credits a month</li>
                <li>{price ? `Then ${perCreditText(price.overage_cents, currency, country)} a credit` : "Stops when they are used"}</li>
                <li>{p.limits_json.seats} people</li>
                <li>{p.limits_json.concurrent_runs === 1 ? "1 task at a time" : `${p.limits_json.concurrent_runs} tasks at a time`}</li>
              </ul>
              <Link className={`btn btn-block${p.code === "starter" ? " btn-primary" : ""}`} href="/signup">{price ? `Try ${p.name}` : "Start free"}</Link>
            </article>
          );
        })}
      </section>
      <section className="site-section">
        <h2>What a credit buys</h2>
        <div className="table-wrap card"><table className="table"><tbody>
          <tr><td>A post that goes live</td><td className="right">{credits(perPost)}</td></tr>
          <tr><td>A finished campaign plan</td><td className="right">{credits(cost("task.goal_completed"))}</td></tr>
          <tr><td>1,000 units (tokens) of AI reading and writing</td><td className="right">{credits(cost("usage.kilotoken"))}</td></tr>
          <tr><td>A lead matched to a campaign</td><td className="right">{credits(cost("outcome.lead"))}</td></tr>
          {onSale && calls ? <>
            <tr><td>A minute of an AI call</td><td className="right">{credits(cost("usage.call_minute"))}</td></tr>
            <tr><td>A text message, per part of 160 characters</td><td className="right">{credits(cost("usage.sms_segment"))}</td></tr>
          </> : null}
        </tbody></table></div>
        {onSale && calls ? <p className="small muted">Calls and texts are an add-on for {money(calls.monthly_cents)} a month on any paid plan. They need your own Twilio number and work only in the countries we have switched on.</p> : null}
        <p className="small muted">Prices do not include tax. Cancel at any time; you keep access until the end of the month you paid for.</p>
      </section>
    </>
  );
}
