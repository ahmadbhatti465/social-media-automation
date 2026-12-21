import { applyStripeEvent, type StripeEvent } from "@/lib/billing/subscriptions";
import { verifyStripeSignature } from "@/lib/billing/stripe";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const secret = process.env.STRIPE_WEBHOOK_SECRET || "";
  if (!secret) return Response.json({ error: "STRIPE_WEBHOOK_SECRET is not configured" }, { status: 503 });
  const raw = await req.text(); // signature is over the exact raw bytes
  if (!verifyStripeSignature(raw, req.headers.get("stripe-signature"), secret)) {
    return Response.json({ error: "invalid signature" }, { status: 400 });
  }
  let event: StripeEvent;
  try { event = JSON.parse(raw); } catch { return Response.json({ error: "bad payload" }, { status: 400 }); }
  try {
    const fresh = await applyStripeEvent(event);
    return Response.json({ received: true, duplicate: !fresh });
  } catch (e) {
    console.error("[stripe] webhook failed", event.type, e);
    return Response.json({ error: "processing failed" }, { status: 500 }); // Stripe retries
  }
}
