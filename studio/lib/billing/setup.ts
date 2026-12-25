import { createHash } from "node:crypto";

import { many, tx } from "../db";
import { APP_NAME } from "../brand";
import { CALLS, type LocalPrice } from "./prices";
import { CENTI, stripe } from "./stripe";

/** Stripe's product tax code for "Software as a service, business use". Confirm it with your tax adviser. */
const TAX_CODE = "txcd_10103001";

/**
 * Creates the meter, products and prices in Stripe from the plan_prices table and
 * remembers their ids. Safe to run again: a price whose amounts did not change is
 * found by its lookup key; changed amounts make a new price for new customers,
 * and existing customers keep theirs.
 */
export async function setUpStripe(log: (line: string) => void, o: { calls?: boolean } = {}): Promise<void> {
  const event = process.env.STRIPE_METER_EVENT_NAME || "gaas_credits";
  const meters = await stripe<{ data: { id: string; event_name: string }[] }>("/billing/meters", { status: "active", limit: 100 }, { method: "GET" });
  const meter = meters.data.find((m) => m.event_name === event) ?? await stripe<{ id: string }>("/billing/meters", {
    display_name: "Extra credits", event_name: event,
    default_aggregation: { formula: "sum" },
    customer_mapping: { type: "by_id", event_payload_key: "stripe_customer_id" },
    value_settings: { event_payload_key: "value" },
  });
  log(`meter ${meter.id}`);

  const rows = await many<LocalPrice>(`SELECT code, currency, monthly_cents, overage_cents::float FROM plan_prices ORDER BY code, currency`);
  const names = new Map((await many<{ code: string; name: string }>(`SELECT code, name FROM plans`)).map((p) => [p.code, p.name]));
  for (const code of [...new Set(rows.map((r) => r.code))]) {
    if (code === CALLS && !o.calls) { log("calls add-on: skipped, not on sale (pass --calls once Stripe has approved it in writing)"); continue; }
    const own = rows.filter((r) => r.code === code);
    if (!own.some((r) => r.currency === "USD")) throw new Error(`${code} has no USD price; it is the base currency.`);
    const product = `${APP_NAME.toLowerCase().replace(/[^a-z0-9]+/g, "_")}_${code}`;
    await stripe(`/products/${product}`, {}, { method: "GET" }).catch(() =>
      stripe("/products", { id: product, name: `${APP_NAME} ${code === CALLS ? "calls and texts" : names.get(code) ?? code}`, tax_code: TAX_CODE }));
    await save(code, "base", await price(product, code, "base", own, (r) => ({ unit_amount: r.monthly_cents }), { interval: "month" }));
    if (own.some((r) => r.overage_cents > 0)) {
      // The meter counts hundredths of a credit, so the price is per hundredth too.
      await save(code, "overage", await price(product, code, "overage", own, (r) => ({ unit_amount_decimal: String(Number((r.overage_cents / CENTI).toFixed(6))) }), { interval: "month", usage_type: "metered", meter: meter.id }));
    }
    log(`${code}: ${own.map((r) => `${r.currency} ${r.monthly_cents / 100}`).join(", ")}`);
  }
}

async function price(product: string, code: string, kind: string, rows: LocalPrice[], amount: (r: LocalPrice) => Record<string, unknown>, recurring: Record<string, unknown>): Promise<string> {
  const key = `${code}_${kind}_${createHash("sha256").update(JSON.stringify([product, recurring, rows.map((r) => [r.currency, amount(r)])])).digest("hex").slice(0, 12)}`;
  const found = await stripe<{ data: { id: string }[] }>("/prices", { lookup_keys: [key], active: true }, { method: "GET" });
  if (found.data[0]) return found.data[0].id;
  const usd = rows.find((r) => r.currency === "USD")!;
  return (await stripe<{ id: string }>("/prices", {
    product, currency: "usd", ...amount(usd), recurring, tax_behavior: "exclusive", lookup_key: key,
    currency_options: Object.fromEntries(rows.filter((r) => r !== usd).map((r) => [r.currency.toLowerCase(), { ...amount(r), tax_behavior: "exclusive" }])),
  }, { idempotencyKey: `price:${key}` })).id;
}

const save = (code: string, kind: string, id: string) => tx(async (db) => {
  await db.query(`UPDATE stripe_prices SET current=false WHERE code=$1 AND kind=$2 AND price_id<>$3`, [code, kind, id]);
  await db.query(`INSERT INTO stripe_prices (price_id, code, kind) VALUES ($1,$2,$3) ON CONFLICT (price_id) DO UPDATE SET current=true`, [id, code, kind]);
});
