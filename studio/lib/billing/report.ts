import { tx } from "../db";
import { sendMeterEvent, stripeConfigured } from "./stripe";

/**
 * Pushes overage credits to Stripe as meter events. Safe to run repeatedly and
 * from several workers: Stripe de-duplicates on `identifier` (our event id).
 */
export async function reportUsage(limit = 200): Promise<{ sent: number; failed: number }> {
  if (!stripeConfigured()) return { sent: 0, failed: 0 };
  const rows = await tx(async (db) => {
    await db.query(`SELECT set_config('app.system','on',true)`);
    return (await db.query<{ id: string; overage_credits: number; created_at: Date; customer: string }>(
      `SELECT e.id, e.overage_credits::float, e.created_at, s.stripe_customer_id AS customer
         FROM billable_events e JOIN subscriptions s ON s.client_id = e.client_id
        WHERE e.overage_credits > 0 AND e.reported_at IS NULL AND s.stripe_customer_id IS NOT NULL
        ORDER BY e.created_at LIMIT $1`, [limit])).rows;
  });
  let sent = 0, failed = 0;
  for (const r of rows) {
    try {
      await sendMeterEvent({ customerId: r.customer, credits: r.overage_credits, identifier: r.id, at: r.created_at });
      await tx(async (db) => {
        await db.query(`SELECT set_config('app.system','on',true)`);
        await db.query(`UPDATE billable_events SET reported_at = now() WHERE id=$1`, [r.id]);
      });
      sent++;
    } catch (e) { failed++; console.error("[billing] meter report failed", r.id, (e as Error).message); }
  }
  return { sent, failed };
}
