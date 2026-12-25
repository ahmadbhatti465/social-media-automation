import assert from "node:assert/strict";
import crypto from "node:crypto";
import test from "node:test";

import { creditsFor, creditsPerUnit, evaluateAccess, overageOf, periodFor, typeOf, type PriceRow } from "../lib/billing/pricing";
import { encodeForm, verifyStripeSignature } from "../lib/billing/stripe";
import type { KnownPrice } from "../lib/billing/prices";
import { mapSubscription } from "../lib/billing/subscriptions";

const book: PriceRow[] = [
  { plan: "*", event_kind: "task.goal_completed", credits_per_unit: 10 },
  { plan: "*", event_kind: "usage.kilotoken", credits_per_unit: 1 },
  { plan: "scale", event_kind: "usage.kilotoken", credits_per_unit: 0.5 },
];

test("price book: plan override beats default; unknown kind is free", () => {
  assert.equal(creditsPerUnit("usage.kilotoken", "starter", book), 1);
  assert.equal(creditsPerUnit("usage.kilotoken", "scale", book), 0.5);
  assert.equal(creditsPerUnit("nope", "starter", book), 0);
  assert.equal(creditsFor("task.goal_completed", 2, "starter", book), 20);
  assert.equal(creditsFor("task.goal_completed", 0, "starter", book), 0);
  assert.equal(typeOf("outcome.lead"), "outcome");
});

test("overage only counts credits beyond the included allowance", () => {
  assert.equal(overageOf(0, 50, 100), 0);
  assert.equal(overageOf(90, 30, 100), 20);   // straddles the line
  assert.equal(overageOf(100, 30, 100), 30);  // fully over
  assert.equal(overageOf(250, 10, 100), 10);  // already well over
});

test("period: live subscription wins, otherwise UTC calendar month", () => {
  const now = new Date("2026-12-22T10:00:00Z");
  const sub = { start: new Date("2026-12-10T00:00:00Z"), end: new Date("2027-01-10T00:00:00Z") };
  assert.equal(periodFor(now, sub).start.toISOString(), sub.start.toISOString());
  const cal = periodFor(now, null);
  assert.equal(cal.start.toISOString(), "2026-12-01T00:00:00.000Z");
  assert.equal(cal.end.toISOString(), "2027-01-01T00:00:00.000Z");
  const expired = periodFor(now, { start: new Date("2026-10-01"), end: new Date("2026-11-01") });
  assert.equal(expired.start.toISOString(), "2026-12-01T00:00:00.000Z");
});

test("access: hard cap, grace period, unpaid, inactive workspace", () => {
  const base = { clientStatus: "active", subStatus: "active", pastDueSince: null, usedCredits: 0, includedCredits: 100, hardCap: false, now: new Date("2026-12-22") };
  assert.ok(evaluateAccess(base).canRun);
  assert.equal(evaluateAccess({ ...base, hardCap: true, usedCredits: 100 }).code, "credits");
  assert.ok(evaluateAccess({ ...base, usedCredits: 5000 }).canRun, "overage plans keep running");
  assert.ok(evaluateAccess({ ...base, subStatus: "past_due", pastDueSince: new Date("2026-12-21") }).canRun, "inside grace");
  assert.equal(evaluateAccess({ ...base, subStatus: "past_due", pastDueSince: new Date("2026-12-10") }).code, "payment");
  assert.equal(evaluateAccess({ ...base, subStatus: "unpaid" }).code, "payment");
  assert.equal(evaluateAccess({ ...base, clientStatus: "paused" }).code, "workspace");
});

test("stripe webhook signature: valid, tampered, stale, missing", () => {
  const secret = "whsec_test";
  const raw = '{"id":"evt_1"}';
  const t = 1_800_000_000;
  const sig = crypto.createHmac("sha256", secret).update(`${t}.${raw}`).digest("hex");
  const header = `t=${t},v1=${sig}`;
  assert.ok(verifyStripeSignature(raw, header, secret, 300, t + 10));
  assert.ok(!verifyStripeSignature(raw + " ", header, secret, 300, t + 10));
  assert.ok(!verifyStripeSignature(raw, header, secret, 300, t + 1000), "stale");
  assert.ok(!verifyStripeSignature(raw, null, secret, 300, t));
  assert.ok(!verifyStripeSignature(raw, header, "", 300, t));
});

test("stripe form encoding handles nesting and arrays", () => {
  const out = encodeForm({ mode: "subscription", line_items: [{ price: "p1", quantity: 1 }], subscription_data: { metadata: { client_id: "c" } } });
  assert.ok(out.includes("line_items%5B0%5D%5Bprice%5D=p1"));
  assert.ok(out.includes("subscription_data%5Bmetadata%5D%5Bclient_id%5D=c"));
});

test("subscription mapping: price id beats metadata; new-API period location; unknown status safe", () => {
  const byPrice = new Map<string, KnownPrice>([["price_growth", { code: "growth", kind: "base" }], ["price_over", { code: "growth", kind: "overage" }], ["price_calls", { code: "calls", kind: "base" }]]);
  const m = mapSubscription({ id: "sub_1", customer: "cus_1", status: "active", metadata: { client_id: "c1", plan_code: "starter" },
    items: { data: [{ price: { id: "price_growth" }, current_period_start: 1000, current_period_end: 2000 }] } }, byPrice);
  assert.equal(m.planCode, "growth");
  assert.equal(m.clientId, "c1");
  assert.equal(m.periodEnd?.getTime(), 2_000_000);
  assert.equal(mapSubscription({ id: "s", customer: "c", status: "weird" }, byPrice).status, "incomplete");
  assert.equal(mapSubscription({ id: "s", customer: "c", status: "incomplete_expired" }, byPrice).status, "canceled");
});

test("checkout: tax, currency and trial are asked for only when they apply", async () => {
  const { checkoutParams } = await import("../lib/billing/stripe");
  const base = { clientId: "c", planCode: "starter", customerId: null, email: "a@x.test", appUrl: "https://x.test", prices: [{ id: "p" }, { id: "o", metered: true }], trialDays: 14 };
  const plain: any = checkoutParams({ ...base, trialDays: 0 });
  assert.ok(!("automatic_tax" in plain) && !("currency" in plain) && !("trial_period_days" in plain.subscription_data));
  assert.deepEqual(plain.line_items, [{ price: "p", quantity: 1 }, { price: "o" }], "a metered price takes no quantity");
  process.env.STRIPE_TAX = "true";
  try {
    const p: any = checkoutParams({ ...base, customerId: "cus_1", currency: "GBP" });
    assert.equal(p.currency, "gbp");
    assert.equal(p.subscription_data.trial_period_days, 14);
    assert.deepEqual([p.automatic_tax.enabled, p.tax_id_collection.enabled, p.customer_update.name], [true, true, "auto"]);
    assert.ok(!("customer_update" in checkoutParams(base)), "Stripe refuses it without a customer");
  } finally { delete process.env.STRIPE_TAX; }
});
