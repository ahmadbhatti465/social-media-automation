import type { PoolClient } from "pg";

import { audit } from "../audit";
import { tx } from "../db";
import { CALLS, knownPrices, stripePrice, type KnownPrice } from "./prices";
import { stripe } from "./stripe";

export interface StripeSub {
  id: string; customer: string; status: string; cancel_at_period_end?: boolean;
  current_period_start?: number; current_period_end?: number;
  currency?: string;
  metadata?: Record<string, string>;
  items?: { data?: { id?: string; price?: { id?: string }; current_period_start?: number; current_period_end?: number }[] };
}
export interface StripeEvent { id: string; type: string; created?: number; data: { object: any } }

const STATUSES = new Set(["trialing", "active", "past_due", "canceled", "incomplete", "unpaid"]);
const ts = (n?: number) => (n ? new Date(n * 1000) : null);

/** Pure: Stripe subscription → our row fields. */
export function mapSubscription(sub: StripeSub, prices: Map<string, KnownPrice>) {
  const item = sub.items?.data?.[0];
  const priceIds = (sub.items?.data ?? []).map((i) => i.price?.id).filter(Boolean) as string[];
  const known = priceIds.map((p) => prices.get(p)).filter((p) => p?.kind === "base") as KnownPrice[];
  const fromPrice = known.find((p) => p.code !== CALLS)?.code;
  const status = sub.status === "incomplete_expired" ? "canceled" : sub.status;
  return {
    clientId: sub.metadata?.client_id ?? null,
    planCode: fromPrice ?? sub.metadata?.plan_code ?? null,
    status: STATUSES.has(status) ? status : "incomplete",
    customerId: sub.customer,
    subscriptionId: sub.id,
    periodStart: ts(sub.current_period_start ?? item?.current_period_start),
    periodEnd: ts(sub.current_period_end ?? item?.current_period_end),
    cancelAtPeriodEnd: !!sub.cancel_at_period_end,
    callsAddon: known.some((p) => p.code === CALLS),
    currency: (sub.currency ?? "").toUpperCase(),
  };
}

async function upsertFromSub(db: PoolClient, sub: StripeSub, known: Map<string, KnownPrice>, at: Date): Promise<string | null> {
  const m = mapSubscription(sub, known);
  let clientId = m.clientId;
  if (!clientId) {
    clientId = (await db.query<{ client_id: string }>(`SELECT client_id FROM subscriptions WHERE stripe_customer_id=$1`, [m.customerId])).rows[0]?.client_id ?? null;
  }
  if (!clientId || !m.planCode) { console.warn("[stripe] subscription without resolvable client/plan", sub.id); return null; }
  await db.query(
    `INSERT INTO subscriptions (client_id, plan_code, status, stripe_customer_id, stripe_subscription_id,
        current_period_start, current_period_end, cancel_at_period_end, calls_addon, currency, stripe_event_at, past_due_since, updated_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11, CASE WHEN $3='past_due' THEN now() END, now())
     ON CONFLICT (client_id) DO UPDATE SET
        plan_code=$2, status=$3, stripe_customer_id=$4, stripe_subscription_id=$5,
        current_period_start=$6, current_period_end=$7, cancel_at_period_end=$8, calls_addon=$9, currency=$10, stripe_event_at=$11,
        past_due_since = CASE WHEN $3='past_due' THEN coalesce(subscriptions.past_due_since, now()) ELSE NULL END,
        updated_at=now()
      -- Not from an older event, and not from an ended subscription once a newer one is running.
      WHERE (subscriptions.stripe_event_at IS NULL OR subscriptions.stripe_event_at <= $11)
        AND NOT ($3='canceled' AND subscriptions.stripe_subscription_id IS DISTINCT FROM $5 AND subscriptions.status IN ('active','trialing','past_due'))`,
    [clientId, m.planCode, m.status, m.customerId, m.subscriptionId, m.periodStart, m.periodEnd, m.cancelAtPeriodEnd, m.callsAddon, m.currency, at]);
  return clientId;
}

/** Applies one verified Stripe event exactly once. Returns false for a duplicate delivery. */
export async function applyStripeEvent(ev: StripeEvent): Promise<boolean> {
  const known = await knownPrices();
  let touched: { clientId: string; action: string } | null = null;
  const fresh = await tx(async (db) => {
    await db.query(`SELECT set_config('app.system','on',true)`);
    const ins = await db.query(`INSERT INTO stripe_events (id, type) VALUES ($1,$2) ON CONFLICT DO NOTHING`, [ev.id, ev.type]);
    if (!ins.rowCount) return false;
    switch (ev.type) {
      case "customer.subscription.created":
      case "customer.subscription.updated":
      case "customer.subscription.deleted": {
        const obj = ev.data.object as StripeSub;
        if (ev.type === "customer.subscription.deleted") obj.status = "canceled";
        const clientId = await upsertFromSub(db, obj, known, ev.created ? new Date(ev.created * 1000) : new Date());
        if (clientId) touched = { clientId, action: `billing.${ev.type.split(".").slice(1).join("_")}` };
        break;
      }
      case "invoice.payment_failed": {
        const customer = ev.data.object.customer as string;
        const r = await db.query<{ client_id: string }>(
          `UPDATE subscriptions SET status='past_due', past_due_since=coalesce(past_due_since, now()), updated_at=now()
            WHERE stripe_customer_id=$1 AND status IN ('active','trialing') RETURNING client_id`, [customer]);
        if (r.rows[0]) touched = { clientId: r.rows[0].client_id, action: "billing.payment_failed" };
        break;
      }
      default: break; // other events are recorded for de-dup only
    }
    return true;
  });
  if (fresh && touched) {
    const t = touched as { clientId: string; action: string };
    await audit({ clientId: t.clientId, actor: { type: "system" }, action: t.action, meta: { stripe_event: ev.id } });
  }
  return fresh;
}

/**
 * Changes a running subscription: another plan, or the add-on on or off. Done here
 * because Stripe's customer portal cannot change a subscription with several prices.
 * The difference is charged or credited now; if the payment fails nothing changes.
 */
export async function changeSubscription(clientId: string, want: { plan?: string; calls?: boolean }): Promise<void> {
  const row = await tx(async (db) => {
    await db.query(`SELECT set_config('app.client_id',$1,true)`, [clientId]);
    return (await db.query<{ stripe_subscription_id: string | null }>(`SELECT stripe_subscription_id FROM subscriptions WHERE client_id=$1`, [clientId])).rows[0];
  });
  if (!row?.stripe_subscription_id) throw new Error("There is no subscription to change yet.");
  const path = `/subscriptions/${row.stripe_subscription_id}`;
  const sub = await stripe<StripeSub>(path, {}, { method: "GET" });
  const known = await knownPrices();
  const items = (sub.items?.data ?? []).map((i) => ({ id: i.id, is: known.get(i.price?.id ?? "") }));

  const changes: Record<string, unknown>[] = [];
  if (want.plan) {
    const base = items.find((i) => i.is?.kind === "base" && i.is.code !== CALLS), over = items.find((i) => i.is?.kind === "overage");
    const price = await stripePrice(want.plan, "base"), overage = await stripePrice(want.plan, "overage");
    if (!base || !price) throw new Error("This subscription cannot be changed here. Contact support.");
    changes.push({ id: base.id, price });
    if (overage) changes.push(over ? { id: over.id, price: overage } : { price: overage });
  }
  if (want.calls !== undefined) {
    const addon = items.find((i) => i.is?.code === CALLS);
    if (want.calls && !addon) {
      const price = await stripePrice(CALLS, "base");
      if (!price) throw new Error("Calls and texts are not on sale yet.");
      changes.push({ price, quantity: 1 });
    } else if (!want.calls && addon) changes.push({ id: addon.id, deleted: true });
  }
  if (!changes.length) return;
  const next = await stripe<StripeSub>(path, {
    items: changes, proration_behavior: "always_invoice", payment_behavior: "error_if_incomplete",
    ...(want.plan ? { metadata: { ...sub.metadata, plan_code: want.plan } } : {}),
  });
  // The webhook says the same a moment later; this shows it at once.
  await tx(async (db) => {
    await db.query(`SELECT set_config('app.system','on',true)`);
    await upsertFromSub(db, next, known, new Date());
  });
}

/** Whether this workspace may place calls and send texts. In mock mode nothing is sent or charged. */
export async function hasCallsAddon(clientId: string): Promise<boolean> {
  if (process.env.MOCK_MODE === "true" || process.env.BILLING_ENFORCE === "false") return true;
  return tx(async (db) => {
    await db.query(`SELECT set_config('app.client_id',$1,true)`, [clientId]);
    return !!(await db.query(`SELECT 1 FROM subscriptions WHERE client_id=$1 AND calls_addon AND status IN ('trialing','active','past_due')`, [clientId])).rowCount;
  });
}

/** Dev/mock: the add-on without Stripe. Refused in production. */
export async function setMockCalls(clientId: string, on: boolean): Promise<void> {
  if (process.env.NODE_ENV === "production") throw new Error("Stripe is not configured.");
  await tx(async (db) => {
    await db.query(`SELECT set_config('app.client_id',$1,true)`, [clientId]);
    const r = await db.query(`UPDATE subscriptions SET calls_addon=$2, updated_at=now() WHERE client_id=$1 AND status IN ('trialing','active','past_due')`, [clientId, on]);
    if (!r.rowCount) throw new Error("Choose a paid plan first.");
  });
}

/** Dev/mock: activate a plan without Stripe. Refused in production. */
export async function activateMockPlan(clientId: string, planCode: string): Promise<void> {
  if (process.env.NODE_ENV === "production") throw new Error("Stripe is not configured.");
  await tx(async (db) => {
    await db.query(`SELECT set_config('app.client_id',$1,true)`, [clientId]);
    await db.query(
      `INSERT INTO subscriptions (client_id, plan_code, status, current_period_start, current_period_end)
       VALUES ($1,$2,'active', date_trunc('month', now()), date_trunc('month', now()) + interval '1 month')
       ON CONFLICT (client_id) DO UPDATE SET plan_code=$2, status='active', past_due_since=NULL,
         current_period_start=date_trunc('month', now()), current_period_end=date_trunc('month', now()) + interval '1 month', updated_at=now()`,
      [clientId, planCode]);
  });
}
