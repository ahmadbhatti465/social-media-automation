import { audit } from "../audit";
import { withTenant } from "../tenant";
import { emitEvent } from "../webhooks/service";
import { loadBillingState } from "./entitlements";
import { creditsFor, overageOf, typeOf, type EventKind, type PriceRow } from "./pricing";

export interface BillableInput {
  clientId: string;
  kind: EventKind;
  quantity: number;
  /** Stable per real-world occurrence, e.g. `post:<id>`. Replays are no-ops. */
  idempotencyKey: string;
  ref?: string;
}

/**
 * Records one billable event, exactly once per (client, idempotencyKey).
 * Price and plan are frozen on the row; overage is computed under a per-client
 * advisory lock so concurrent workers can't double-count the included allowance.
 * Returns true when a new event was written.
 */
export async function recordBillable(i: BillableInput): Promise<boolean> {
  if (!(i.quantity > 0)) return false;
  const result = await withTenant(i.clientId, async (db) => {
    await db.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [`billing:${i.clientId}`]);
    const dupe = await db.query(`SELECT 1 FROM billable_events WHERE client_id=$1 AND idempotency_key=$2`, [i.clientId, i.idempotencyKey]);
    if (dupe.rowCount) return { written: false, crossed: false };

    const state = await loadBillingState(db, i.clientId);
    const book = (await db.query<PriceRow>(`SELECT plan, event_kind, credits_per_unit::float FROM price_book`)).rows;
    const credits = creditsFor(i.kind, i.quantity, state.plan.code, book);
    const overage = state.plan.hard_cap ? 0 : overageOf(state.usedCredits, credits, state.plan.included_credits);
    await db.query(
      `INSERT INTO billable_events (client_id, type, event_kind, ref, quantity, credits, overage_credits, plan_code, period_start, idempotency_key)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [i.clientId, typeOf(i.kind), i.kind, i.ref ?? "", i.quantity, credits, overage, state.plan.code, state.period.start, i.idempotencyKey]);

    // Audit M4: flag when this event is the first to tip the workspace into
    // billable overage this period (the alert is emitted after the tx commits).
    return { written: true, crossed: overage > 0 && state.overageCredits <= 0 };
  });

  if (result.crossed) {
    // Best-effort: a durable audit entry plus a webhook the customer can subscribe
    // to. Never let an alert failure undo a committed, correctly-metered event.
    try {
      await audit({ clientId: i.clientId, actor: { type: "system", id: "billing" }, action: "billing.overage_started", meta: { kind: i.kind } });
      await emitEvent(i.clientId, "billing.overage_started", { period_started: true, kind: i.kind }).catch(() => undefined);
    } catch (e) {
      console.error("[billing] overage alert failed", i.clientId, e);
    }
  }
  return result.written;
}

/** Metering must never break the agent pipeline: log and continue. */
export async function recordBillableSafe(i: BillableInput): Promise<void> {
  try { await recordBillable(i); } catch (e) { console.error("[billing] metering failed", i.idempotencyKey, e); }
}
