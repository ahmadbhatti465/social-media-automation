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

export const priceIdFor = (code: string, dbValue: string | null) =>
  dbValue || process.env[`STRIPE_PRICE_${code.toUpperCase()}`] || null;

export async function createCheckoutSession(i: {
  clientId: string; planCode: string; priceId: string; customerId: string | null; email: string; appUrl: string;
}): Promise<string> {
  const overage = process.env.STRIPE_OVERAGE_PRICE_ID; // metered price bound to the credits meter
  const s = await stripe<{ url: string }>("/checkout/sessions", {
    mode: "subscription",
    client_reference_id: i.clientId,
    ...(i.customerId ? { customer: i.customerId } : { customer_email: i.email }),
    line_items: [{ price: i.priceId, quantity: 1 }, ...(overage ? [{ price: overage }] : [])],
    subscription_data: { metadata: { client_id: i.clientId, plan_code: i.planCode } },
    success_url: `${i.appUrl}/settings/billing?checkout=success`,
    cancel_url: `${i.appUrl}/settings/billing?checkout=cancelled`,
    allow_promotion_codes: true,
  }, { idempotencyKey: `checkout:${i.clientId}:${i.planCode}:${Math.floor(Date.now() / 60000)}` });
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
