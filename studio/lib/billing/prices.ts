import { many, one } from "../db";
import { localeFor } from "../locale";
import { stripeConfigured } from "./stripe";

/** The calls and texts add-on. It is its own product, so it can be sold, or not, apart from the plans. */
export const CALLS = "calls";
export interface LocalPrice { code: string; currency: string; monthly_cents: number; overage_cents: number }

/** True once scripts/stripe-setup.ts has made prices with every currency on them. */
const pricesInStripe = async () => !!(await one(`SELECT 1 FROM stripe_prices LIMIT 1`));

/** Prices in the wanted currency, or in USD when we do not sell in it. */
export async function pricesIn(currency: string): Promise<{ currency: string; byCode: Map<string, LocalPrice> }> {
  // With hand-made Stripe prices only USD is known to be right, and what we show must be what is charged.
  const local = !stripeConfigured() || (await pricesInStripe());
  const rows = await many<LocalPrice>(`SELECT code, currency, monthly_cents, overage_cents::float FROM plan_prices WHERE currency = ANY($1)`, [[local ? currency : "USD", "USD"]]);
  const own = rows.filter((r) => r.currency === currency);
  const use = own.length ? own : rows.filter((r) => r.currency === "USD");
  return { currency: use[0]?.currency ?? "USD", byCode: new Map(use.map((r) => [r.code, r])) };
}

export const soldCurrencies = async (): Promise<string[]> =>
  (await many<{ currency: string }>(`SELECT DISTINCT currency FROM plan_prices ORDER BY currency`)).map((r) => r.currency);

/** Whether the add-on can be bought here. Simulated billing always can; Stripe needs its price. */
export async function callsOnSale(): Promise<boolean> {
  return !stripeConfigured() || !!(await stripePrice(CALLS, "base"));
}

/** The Stripe price to sell now: from the setup script, else the older single-price settings. */
export async function stripePrice(code: string, kind: "base" | "overage"): Promise<string | null> {
  const row = await one<{ price_id: string }>(`SELECT price_id FROM stripe_prices WHERE code=$1 AND kind=$2 AND current`, [code, kind]);
  if (row) return row.price_id;
  if (kind === "overage") return process.env.STRIPE_OVERAGE_PRICE_ID || null;
  const plan = await one<{ stripe_price_id: string | null }>(`SELECT stripe_price_id FROM plans WHERE code=$1`, [code]);
  return plan?.stripe_price_id || process.env[`STRIPE_PRICE_${code.toUpperCase()}`] || null;
}

export interface KnownPrice { code: string; kind: "base" | "overage" }

/** Every price id a subscription of ours can hold, old ones included. */
export async function knownPrices(): Promise<Map<string, KnownPrice>> {
  const out = new Map<string, KnownPrice>();
  for (const p of await many<{ code: string; stripe_price_id: string | null }>(`SELECT code, stripe_price_id FROM plans`)) {
    const id = p.stripe_price_id || process.env[`STRIPE_PRICE_${p.code.toUpperCase()}`];
    if (id) out.set(id, { code: p.code, kind: "base" });
  }
  if (process.env.STRIPE_OVERAGE_PRICE_ID) out.set(process.env.STRIPE_OVERAGE_PRICE_ID, { code: "", kind: "overage" });
  for (const r of await many<KnownPrice & { price_id: string }>(`SELECT price_id, code, kind FROM stripe_prices`)) out.set(r.price_id, { code: r.code, kind: r.kind });
  return out;
}

export const priceText = (cents: number, currency: string, country = "US"): string =>
  new Intl.NumberFormat(localeFor(country), { style: "currency", currency, minimumFractionDigits: cents % 100 ? 2 : 0, maximumFractionDigits: 2 }).format(cents / 100);

/** A price per credit is a fraction of a unit: "$0.06", "£0.032". */
export const perCreditText = (cents: number, currency: string, country = "US"): string =>
  new Intl.NumberFormat(localeFor(country), { style: "currency", currency, minimumFractionDigits: 2, maximumFractionDigits: 4 }).format(cents / 100);
