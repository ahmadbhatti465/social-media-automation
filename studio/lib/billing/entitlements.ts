import type { PoolClient } from "pg";

import { one } from "../db";
import { withTenant } from "../tenant";
import {
  ENTITLING_STATUSES, evaluateAccess, periodFor, type Access, type Period,
} from "./pricing";

export interface PlanRow {
  code: string; name: string; monthly_price_cents: number; included_credits: number;
  overage_cents_per_credit: number; hard_cap: boolean; limits_json: Record<string, number>;
  stripe_price_id: string | null;
}
export interface BillingState {
  plan: PlanRow;
  subStatus: string | null;
  cancelAtPeriodEnd: boolean;
  /** Stops at the included credits: the free plan, and any trial. Nobody should owe money for trying it. */
  capped: boolean;
  callsAddon: boolean;
  /** What the running subscription is billed in; "" without one. */
  currency: string;
  hadSubscription: boolean;
  stripeCustomerId: string | null;
  period: Period;
  usedCredits: number;
  overageCredits: number;
  access: Access;
}

/** Billing enforcement is on unless explicitly disabled (self-hosted / agency installs). */
export const billingEnforced = () => process.env.BILLING_ENFORCE !== "false";

/** Loads the effective plan, period, usage and access verdict inside an open tenant tx. */
export async function loadBillingState(db: PoolClient, clientId: string, now = new Date()): Promise<BillingState> {
  const client = (await db.query<{ status: string; managed: boolean }>(`SELECT status, managed FROM clients WHERE id=$1`, [clientId])).rows[0];
  const sub = (await db.query<{
    plan_code: string; status: string; stripe_customer_id: string | null; current_period_start: Date | null;
    current_period_end: Date | null; cancel_at_period_end: boolean; past_due_since: Date | null;
    calls_addon: boolean; currency: string; stripe_subscription_id: string | null;
  }>(`SELECT * FROM subscriptions WHERE client_id=$1`, [clientId])).rows[0];

  const entitled = !!sub && (ENTITLING_STATUSES as readonly string[]).includes(sub.status);
  const planCode = entitled ? sub!.plan_code : client?.managed ? "managed" : "free";
  const plan = (await db.query<PlanRow>(`SELECT * FROM plans WHERE code=$1`, [planCode])).rows[0];
  if (!plan) throw new Error(`unknown plan ${planCode}`);
  const period = periodFor(now, entitled ? { start: sub!.current_period_start, end: sub!.current_period_end } : null);

  const used = (await db.query<{ c: number; o: number }>(
    `SELECT coalesce(sum(credits),0)::float c, coalesce(sum(overage_credits),0)::float o
       FROM billable_events WHERE client_id=$1 AND period_start=$2`, [clientId, period.start])).rows[0];

  const capped = plan.hard_cap || (entitled && sub!.status === "trialing");
  const access = evaluateAccess({
    clientStatus: client?.status ?? "active",
    subStatus: sub?.status ?? null,
    pastDueSince: sub?.past_due_since ?? null,
    usedCredits: used.c, includedCredits: plan.included_credits, hardCap: capped, now,
  });
  return {
    plan, subStatus: sub?.status ?? null, cancelAtPeriodEnd: sub?.cancel_at_period_end ?? false,
    capped, callsAddon: entitled && sub!.calls_addon, currency: entitled ? sub!.currency : "", hadSubscription: !!sub?.stripe_subscription_id,
    stripeCustomerId: sub?.stripe_customer_id ?? null, period,
    usedCredits: used.c, overageCredits: used.o, access,
  };
}

export const getBillingState = (clientId: string) => withTenant(clientId, (db) => loadBillingState(db, clientId));

/** Throws a user-readable error when this tenant may not start/continue agent work. */
export async function assertCanRun(clientId: string): Promise<void> {
  const a = await canRun(clientId);
  if (!a.canRun) throw new Error(a.reason);
}

/** Non-throwing variant for the worker. */
export async function canRun(clientId: string): Promise<Access> {
  if (!billingEnforced()) {
    // Suspending a workspace must work even where billing is switched off.
    const status = (await one<{ status: string }>(`SELECT status FROM clients WHERE id=$1`, [clientId]))?.status ?? "missing";
    return status === "active" ? { canRun: true, code: "ok", reason: "" } : { canRun: false, code: "workspace", reason: `Workspace is ${status}.` };
  }
  return (await getBillingState(clientId)).access;
}
