"use server";

import { redirect } from "next/navigation";

import { audit } from "../audit";
import { requireUser } from "../auth";
import { one } from "../db";
import { resolveClient } from "../queries";
import { can } from "../rbac";
import { getBillingState } from "./entitlements";
import { ENTITLING_STATUSES } from "./pricing";
import { activateMockPlan } from "./subscriptions";
import { createCheckoutSession, createPortalSession, priceIdFor, stripeConfigured } from "./stripe";

const back = (q: string): never => redirect(`/settings/billing?${q}`);
const appUrl = () => (process.env.APP_URL || "http://localhost:3000").replace(/\/$/, "");

async function ownerCtx() {
  const user = await requireUser();
  if (!can(user.role, "manage_billing")) back("error=" + encodeURIComponent("Only the workspace owner can manage billing."));
  return { user, client: await resolveClient(user) };
}

export async function startCheckoutAction(fd: FormData): Promise<void> {
  const { user, client } = await ownerCtx();
  const planCode = String(fd.get("plan") ?? "");
  const plan = await one<{ code: string; stripe_price_id: string | null; monthly_price_cents: number }>(
    `SELECT code, stripe_price_id, monthly_price_cents FROM plans WHERE code=$1 AND active AND code <> 'free'`, [planCode]);
  if (!plan) back("error=" + encodeURIComponent("Unknown plan."));

  let url = "";
  try {
    if (!stripeConfigured()) {
      await activateMockPlan(client.id, plan!.code); // dev only; throws in production
      await audit({ clientId: client.id, actor: { type: "user", id: user.id }, action: "billing.mock_activate", target: plan!.code });
      url = "/settings/billing?checkout=success";
    } else {
      const priceId = priceIdFor(plan!.code, plan!.stripe_price_id);
      if (!priceId) throw new Error(`No Stripe price configured for ${plan!.code}.`);
      const state = await getBillingState(client.id);
      // Audit M3: a workspace already has at most one subscription row (client_id
      // is the PK). If that subscription is live, a *new* checkout would create a
      // second Stripe subscription that keeps billing. Plan changes for an
      // existing subscriber go through the billing portal instead.
      if (state.stripeCustomerId && (ENTITLING_STATUSES as readonly string[]).includes(state.subStatus ?? "")) {
        url = await createPortalSession(state.stripeCustomerId, `${appUrl()}/settings/billing`);
        await audit({ clientId: client.id, actor: { type: "user", id: user.id }, action: "billing.portal_for_change", target: plan!.code });
      } else {
        url = await createCheckoutSession({
          clientId: client.id, planCode: plan!.code, priceId, customerId: state.stripeCustomerId, email: user.email, appUrl: appUrl(),
        });
        await audit({ clientId: client.id, actor: { type: "user", id: user.id }, action: "billing.checkout_start", target: plan!.code });
      }
    }
  } catch (e) {
    back("error=" + encodeURIComponent((e as Error).message.slice(0, 200)));
  }
  redirect(url);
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
