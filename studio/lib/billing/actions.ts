"use server";

import { redirect } from "next/navigation";

import { audit } from "../audit";
import { requireUser } from "../auth";
import { one } from "../db";
import { resolveClient } from "../queries";
import { can } from "../rbac";
import { getBillingState } from "./entitlements";
import { ENTITLING_STATUSES, trialDays } from "./pricing";
import { CALLS, callsOnSale, pricesIn, stripePrice } from "./prices";
import { activateMockPlan, changeSubscription, setMockCalls } from "./subscriptions";
import { createCheckoutSession, createPortalSession, stripeConfigured } from "./stripe";

const back = (q: string): never => redirect(`/settings/billing?${q}`);
const appUrl = () => (process.env.APP_URL || "http://localhost:3000").replace(/\/$/, "");

async function ownerCtx() {
  const user = await requireUser();
  if (!can(user.role, "manage_billing")) back("error=" + encodeURIComponent("Only the workspace owner can manage billing."));
  const client = await resolveClient(user);
  if (client.managed) back("error=" + encodeURIComponent("Your service is invoiced directly, so there is nothing to pay here."));
  return { user, client };
}

export async function startCheckoutAction(fd: FormData): Promise<void> {
  const { user, client } = await ownerCtx();
  const planCode = String(fd.get("plan") ?? "");
  const plan = await one<{ code: string }>(
    `SELECT code FROM plans WHERE code=$1 AND active AND code <> 'free'`, [planCode]);
  if (!plan) back("error=" + encodeURIComponent("Unknown plan."));

  let url = "";
  try {
    if (!stripeConfigured()) {
      await activateMockPlan(client.id, plan!.code); // dev only; throws in production
      await audit({ clientId: client.id, actor: { type: "user", id: user.id }, action: "billing.mock_activate", target: plan!.code });
      url = "/settings/billing?checkout=success";
    } else {
      const base = await stripePrice(plan!.code, "base"), overage = await stripePrice(plan!.code, "overage");
      if (!base) throw new Error(`No Stripe price configured for ${plan!.code}.`);
      const state = await getBillingState(client.id);
      if ((ENTITLING_STATUSES as readonly string[]).includes(state.subStatus ?? "") && state.stripeCustomerId) {
        // Audit M3: a second checkout would start a second subscription that keeps billing.
        await changeSubscription(client.id, { plan: plan!.code });
        await audit({ clientId: client.id, actor: { type: "user", id: user.id }, action: "billing.plan_change", target: plan!.code });
        url = "/settings/billing?checkout=success";
      } else {
        const { currency } = await pricesIn(client.currency);
        url = await createCheckoutSession({
          clientId: client.id, planCode: plan!.code, customerId: state.stripeCustomerId, email: user.email, appUrl: appUrl(),
          prices: [{ id: base }, ...(overage ? [{ id: overage, metered: true }] : [])],
          currency: currency === "USD" ? undefined : currency,
          trialDays: state.hadSubscription ? 0 : trialDays(),
        });
        await audit({ clientId: client.id, actor: { type: "user", id: user.id }, action: "billing.checkout_start", target: plan!.code });
      }
    }
  } catch (e) {
    back("error=" + encodeURIComponent((e as Error).message.slice(0, 200)));
  }
  redirect(url);
}

/** Turns the calls and texts add-on on or off. */
export async function setCallsAction(fd: FormData): Promise<void> {
  const { user, client } = await ownerCtx();
  const on = fd.get("on") === "1";
  try {
    if (on && !(await callsOnSale())) throw new Error("Calls and texts are not on sale yet.");
    if (!stripeConfigured()) await setMockCalls(client.id, on); else await changeSubscription(client.id, { calls: on });
    await audit({ clientId: client.id, actor: { type: "user", id: user.id }, action: on ? "billing.addon_on" : "billing.addon_off", target: CALLS });
  } catch (e) { back("error=" + encodeURIComponent((e as Error).message.slice(0, 200))); }
  back("checkout=success");
}

export async function openPortalAction(): Promise<void> {
  const { client } = await ownerCtx();
  let url = "";
  try {
    const state = await getBillingState(client.id);
    if (!stripeConfigured() || !state.stripeCustomerId) throw new Error("No Stripe subscription to manage yet.");
    url = await createPortalSession(state.stripeCustomerId, `${appUrl()}/settings/billing`);
  } catch (e) {
    back("error=" + encodeURIComponent((e as Error).message.slice(0, 200)));
  }
  redirect(url);
}
