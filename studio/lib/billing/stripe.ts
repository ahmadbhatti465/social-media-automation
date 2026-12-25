import crypto from "node:crypto";

/**
 * Minimal Stripe REST client (fetch, no SDK) + webhook signature verification.
 * Without STRIPE_SECRET_KEY, billing runs in "mock" mode outside production.
 */
const API = "https://api.stripe.com/v1";
/** Meter unit = 1/100 credit, so fractional token-usage credits are not rounded up into overbilling. */
export const CENTI = 100;

export const stripeConfigured = () => !!process.env.STRIPE_SECRET_KEY;

/** Stripe's nested form encoding: a[b][0]=c */
export function encodeForm(params: Record<string, unknown>, prefix = ""): string[] {
  const out: string[] = [];
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null) continue;
    const key = prefix ? `${prefix}[${k}]` : k;
    if (Array.isArray(v)) {
      v.forEach((item, i) => {
        if (item !== null && typeof item === "object") out.push(...encodeForm(item as Record<string, unknown>, `${key}[${i}]`));
        else out.push(`${encodeURIComponent(`${key}[${i}]`)}=${encodeURIComponent(String(item))}`);
      });
    } else if (typeof v === "object") {
      out.push(...encodeForm(v as Record<string, unknown>, key));
    } else {
      out.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(v))}`);
    }
  }
  return out;
}

export async function stripe<T = Record<string, any>>(
  path: string, params: Record<string, unknown> = {}, opts: { idempotencyKey?: string; method?: "POST" | "GET" } = {},
): Promise<T> {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) throw new Error("Stripe is not configured (STRIPE_SECRET_KEY).");
  const method = opts.method ?? "POST";
  const body = encodeForm(params).join("&");
  const res = await fetch(method === "GET" && body ? `${API}${path}?${body}` : `${API}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${key}`,
      "content-type": "application/x-www-form-urlencoded",
      ...(opts.idempotencyKey ? { "idempotency-key": opts.idempotencyKey } : {}),
    },
    body: method === "POST" ? body : undefined,
  });
  const json = (await res.json().catch(() => ({}))) as any;
  if (!res.ok) throw new Error(`Stripe ${path}: ${json?.error?.message ?? res.status}`);
  return json as T;
}

/** Verifies `Stripe-Signature` (t=…,v1=…) over the raw body; rejects stale timestamps. */
export function verifyStripeSignature(raw: string, header: string | null, secret: string, toleranceSec = 300, nowSec = Math.floor(Date.now() / 1000)): boolean {
  if (!header || !secret) return false;
  const parts = Object.fromEntries(header.split(",").map((p) => p.split("=") as [string, string]));
  const t = Number(parts.t);
  const sigs = header.split(",").filter((p) => p.startsWith("v1=")).map((p) => p.slice(3));
  if (!t || !sigs.length || Math.abs(nowSec - t) > toleranceSec) return false;
  const expected = crypto.createHmac("sha256", secret).update(`${t}.${raw}`).digest("hex");
  return sigs.some((s) => s.length === expected.length && crypto.timingSafeEqual(Buffer.from(s), Buffer.from(expected)));
}

export interface CheckoutInput {
  clientId: string; planCode: string; customerId: string | null; email: string; appUrl: string;
  /** Base plan first, then the metered overage price and any add-on. */
  prices: { id: string; metered?: boolean }[];
  /** Only when every price has it; otherwise Stripe refuses the session. */
  currency?: string;
  trialDays: number;
}

/** Pure: the Checkout request. */
export function checkoutParams(i: CheckoutInput): Record<string, unknown> {
  const tax = process.env.STRIPE_TAX === "true"; // needs Stripe Tax switched on in the account
  return {
    mode: "subscription",
    client_reference_id: i.clientId,
    ...(i.customerId ? { customer: i.customerId } : { customer_email: i.email }),
    line_items: i.prices.map((p) => (p.metered ? { price: p.id } : { price: p.id, quantity: 1 })),
    ...(i.currency ? { currency: i.currency.toLowerCase() } : {}),
    subscription_data: {
      metadata: { client_id: i.clientId, plan_code: i.planCode },
      ...(i.trialDays > 0 ? { trial_period_days: i.trialDays } : {}),
    },
    ...(tax ? {
      automatic_tax: { enabled: true },
      tax_id_collection: { enabled: true },
      billing_address_collection: "required",
      ...(i.customerId ? { customer_update: { address: "auto", name: "auto" } } : {}),
    } : {}),
    success_url: `${i.appUrl}/settings/billing?checkout=success`,
    cancel_url: `${i.appUrl}/settings/billing?checkout=cancelled`,
    allow_promotion_codes: true,
  };
}

export async function createCheckoutSession(i: CheckoutInput): Promise<string> {
  const s = await stripe<{ url: string }>("/checkout/sessions", checkoutParams(i),
    { idempotencyKey: `checkout:${i.clientId}:${i.prices.map((p) => p.id).join("+")}:${Math.floor(Date.now() / 60000)}` });
  return s.url;
}

export async function createPortalSession(customerId: string, returnUrl: string): Promise<string> {
  return (await stripe<{ url: string }>("/billing_portal/sessions", { customer: customerId, return_url: returnUrl })).url;
}

export async function sendMeterEvent(i: { customerId: string; credits: number; identifier: string; at: Date }): Promise<void> {
  await stripe("/billing/meter_events", {
    event_name: process.env.STRIPE_METER_EVENT_NAME || "gaas_credits",
    identifier: i.identifier, // Stripe de-duplicates on this
    timestamp: Math.floor(i.at.getTime() / 1000),
    payload: { stripe_customer_id: i.customerId, value: Math.max(1, Math.round(i.credits * CENTI)) },
  });
}
