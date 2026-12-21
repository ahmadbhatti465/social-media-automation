import type { PoolClient } from "pg";

import { audit } from "../audit";
import { tx } from "../db";

export interface StripeSub {
  id: string; customer: string; status: string; cancel_at_period_end?: boolean;
  current_period_start?: number; current_period_end?: number;
  metadata?: Record<string, string>;
  items?: { data?: { price?: { id?: string }; current_period_start?: number; current_period_end?: number }[] };
}
export interface StripeEvent { id: string; type: string; data: { object: any } }

const STATUSES = new Set(["trialing", "active", "past_due", "canceled", "incomplete", "unpaid"]);
const ts = (n?: number) => (n ? new Date(n * 1000) : null);

/** Pure: Stripe subscription → our row fields. `planByPrice` maps stripe price id → plan code. */
export function mapSubscription(sub: StripeSub, planByPrice: Map<string, string>) {
  const item = sub.items?.data?.[0];
  const priceIds = (sub.items?.data ?? []).map((i) => i.price?.id).filter(Boolean) as string[];
  const fromPrice = priceIds.map((p) => planByPrice.get(p)).find(Boolean);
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
  };
}

async function upsertFromSub(db: PoolClient, sub: StripeSub): Promise<string | null> {
  const prices = (await db.query<{ code: string; stripe_price_id: string | null }>(`SELECT code, stripe_price_id FROM plans`)).rows;
  const planByPrice = new Map<string, string>();
  for (const p of prices) {
    const id = p.stripe_price_id || process.env[`STRIPE_PRICE_${p.code.toUpperCase()}`];
    if (id) planByPrice.set(id, p.code);
  }
  const m = mapSubscription(sub, planByPrice);
  let clientId = m.clientId;
  if (!clientId) {
    clientId = (await db.query<{ client_id: string }>(`SELECT client_id FROM subscriptions WHERE stripe_customer_id=$1`, [m.customerId])).rows[0]?.client_id ?? null;
  }
  if (!clientId || !m.planCode) { console.warn("[stripe] subscription without resolvable client/plan", sub.id); return null; }
  await db.query(
    `INSERT INTO subscriptions (client_id, plan_code, status, stripe_customer_id, stripe_subscription_id,
        current_period_start, current_period_end, cancel_at_period_end, past_due_since, updated_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8, CASE WHEN $3='past_due' THEN now() END, now())
     ON CONFLICT (client_id) DO UPDATE SET
        plan_code=$2, status=$3, stripe_customer_id=$4, stripe_subscription_id=$5,
        current_period_start=$6, current_period_end=$7, cancel_at_period_end=$8,
        past_due_since = CASE WHEN $3='past_due' THEN coalesce(subscriptions.past_due_since, now()) ELSE NULL END,
        updated_at=now()`,
    [clientId, m.planCode, m.status, m.customerId, m.subscriptionId, m.periodStart, m.periodEnd, m.cancelAtPeriodEnd]);
  return clientId;
}

/** Applies one verified Stripe event exactly once. Returns false for a duplicate delivery. */
export async function applyStripeEvent(ev: StripeEvent): Promise<boolean> {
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
        const clientId = await upsertFromSub(db, obj);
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
