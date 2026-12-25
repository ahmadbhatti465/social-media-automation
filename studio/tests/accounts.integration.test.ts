import assert from "node:assert/strict";
import test from "node:test";

process.env.MOCK_MODE = "true";
process.env.QUEUE_DISABLED = "true";
const skip = process.env.GOAL_IT !== "1";

test("accounts: reset links, one-time use, and ending sessions", { skip }, async () => {
  const A = await import("../lib/auth"), { one } = await import("../lib/db");
  const email = `acc-${Date.now().toString(36)}@x.test`;
  const r: any = await A.signUp({ name: "Acc", email, password: "Passw0rdOLD", confirm: "Passw0rdOLD", company: "Acc", terms: "v-test", profile: { country: "GB", industry: "general", timezone: "Europe/London" } });
  assert.ok(r.ok);
  const user = () => one<any>(`SELECT * FROM users WHERE lower(email)=$1`, [email]);
  assert.equal((await user()).terms_version, "v-test");
  assert.ok((await user()).terms_accepted_at);

  const token = (await A.createLoginToken(email, "reset"))!;
  assert.equal(await one(`SELECT 1 FROM login_tokens WHERE token=$1`, [token]), null, "the table does not hold the token itself");
  assert.equal(await A.consumeLoginToken(token), null, "a reset link is not a sign-in link");
  assert.equal(await A.resetTokenValid(token), true);
  assert.deepEqual(await A.resetPassword(token, "short", "short"), { code: "password" });
  assert.deepEqual(await A.resetPassword(token, "Passw0rdNEW", "Passw0rdNEx"), { code: "password-match" });
  const before = (await user()).session_epoch;
  const spare = (await A.createLoginToken(email))!;
  const races = await Promise.all([1, 2, 3].map(() => A.resetPassword(token, "Passw0rdNEW", "Passw0rdNEW")));
  assert.equal(races.filter((x) => "userId" in x).length, 1, "works once");
  assert.equal((await user()).session_epoch, before + 1, "older sessions ended");
  assert.equal(await A.consumeLoginToken(spare), null, "links sent before the reset are dead");
  assert.equal((await A.signIn(email, "Passw0rdOLD")).ok, false);
  assert.equal((await A.signIn(email, "Passw0rdNEW")).ok, true);

  const id = (await user()).id as string;
  assert.equal(await A.changePassword(id, "wrong", "Passw0rdTRE", "Passw0rdTRE"), "current");
  assert.equal(await A.changePassword(id, "Passw0rdNEW", "Passw0rdTRE", "Passw0rdTRE"), null);
  await A.signOutEverywhere(r.user);
  assert.equal((await user()).session_epoch, before + 3);

  const s = A.createSessionToken(id, 4);
  assert.deepEqual(A.readSessionToken(s), { userId: id, epoch: 4 });
  const [u, , exp, sig] = s.split(".");
  assert.equal(A.readSessionToken([u, "5", exp, sig].join(".")), null, "the epoch is signed");
  assert.equal(A.readSessionToken([u, exp, sig].join(".")), null, "sessions from before are refused");
});

test("billing: Stripe set-up, add-on, plan change, late events, trial cap", { skip }, async (t) => {
  const { signUp } = await import("../lib/auth"), { pool } = await import("../lib/db");
  const { setUpStripe } = await import("../lib/billing/setup");
  const { pricesIn, stripePrice } = await import("../lib/billing/prices");
  const { applyStripeEvent, changeSubscription, hasCallsAddon } = await import("../lib/billing/subscriptions");
  const { getBillingState } = await import("../lib/billing/entitlements");
  const { recordBillable } = await import("../lib/billing/meter");
  const tag = Date.now().toString(36);
  const r: any = await signUp({ name: "Pay", email: `pay-${tag}@x.test`, password: "Passw0rdPAY", confirm: "Passw0rdPAY", company: "Pay", profile: { country: "GB", industry: "general", timezone: "Europe/London" } });
  const C = r.user.client_id as string;

  // A stand-in for Stripe that remembers prices and one subscription.
  const calls: { method: string; path: string; body: URLSearchParams }[] = [];
  const prices = new Map<string, string>();
  let sub: any, declined = false;
  const real = globalThis.fetch;
  globalThis.fetch = (async (url: string, init: any) => {
    const u = new URL(url), path = u.pathname.replace("/v1", ""), body = new URLSearchParams(init.body ?? u.search);
    assert.equal(u.host, "api.stripe.com");
    calls.push({ method: init.method, path, body });
    const send = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status });
    if (path === "/billing/meters") return send(init.method === "GET" ? { data: [] } : { id: "mtr_1" });
    if (path.startsWith("/products")) return init.method === "GET" ? send({ error: { message: "none" } }, 404) : send({ id: body.get("id") });
    if (path === "/prices" && init.method === "GET") { const id = prices.get(body.get("lookup_keys[0]")!); return send({ data: id ? [{ id }] : [] }); }
    if (path === "/prices") { const id = `price_${tag}_${prices.size}`; prices.set(body.get("lookup_key")!, id); return send({ id }); }
    if (path.startsWith("/subscriptions/")) {
      if (init.method === "GET") return send(sub);
      if (declined) return send({ error: { message: "Your card was declined." } }, 402);
      for (let i = 0; body.has(`items[${i}][price]`) || body.has(`items[${i}][id]`); i++) {
        const id = body.get(`items[${i}][id]`), price = body.get(`items[${i}][price]`);
        if (body.get(`items[${i}][deleted]`)) sub.items.data = sub.items.data.filter((x: any) => x.id !== id);
        else if (id) sub.items.data.find((x: any) => x.id === id).price.id = price;
        else sub.items.data.push({ id: `si_${i}_new`, price: { id: price } });
      }
      return send(sub);
    }
    return send({ error: { message: `unexpected ${path}` } }, 400);
  }) as typeof fetch;
  process.env.STRIPE_SECRET_KEY = "sk_test_x";
  t.after(async () => {
    globalThis.fetch = real; delete process.env.STRIPE_SECRET_KEY;
    await pool.query(`DELETE FROM stripe_prices WHERE price_id LIKE $1`, [`price_${tag}_%`]);
    await pool.end();
  });

  await t.test("without prices in Stripe only USD is shown; after set-up, local prices", async () => {
    await pool.query(`DELETE FROM stripe_prices`);
    assert.equal((await pricesIn("GBP")).currency, "USD");
    await setUpStripe(() => {});
    assert.equal(await stripePrice("calls", "base"), null, "the add-on is not on sale by default");
    await setUpStripe(() => {}, { calls: true });
    const made = calls.filter((c) => c.method === "POST" && c.path === "/prices");
    assert.equal(made.length, 7, "three plans with an overage price each, and the add-on; none made twice");
    const starter = made.find((c) => c.body.get("lookup_key")!.startsWith("starter_base"))!.body;
    assert.deepEqual([starter.get("currency"), starter.get("unit_amount"), starter.get("currency_options[gbp][unit_amount]"), starter.get("tax_behavior")], ["usd", "4900", "3900", "exclusive"]);
    const over = made.find((c) => c.body.get("lookup_key")!.startsWith("starter_overage"))!.body;
    assert.equal(over.get("unit_amount_decimal"), "0.06", "6 cents a credit is 0.06 cents per hundredth of one");
    assert.equal(over.get("recurring[meter]"), "mtr_1");
    const gb = await pricesIn("GBP");
    assert.deepEqual([gb.currency, gb.byCode.get("starter")!.monthly_cents], ["GBP", 3900]);
    assert.equal((await pricesIn("PKR")).currency, "USD", "a currency we do not sell in");
  });

  const now = Math.floor(Date.now() / 1000);
  const event = (id: string, type: string, object: any, created = now) => applyStripeEvent({ id: `evt_${tag}_${id}`, type: `customer.subscription.${type}`, created, data: { object: structuredClone(object) } });

  await t.test("a trial stops at its credits and never adds a charge", async () => {
    sub = { id: `sub_${tag}`, customer: `cus_${tag}`, status: "trialing", currency: "gbp", metadata: { client_id: C, plan_code: "starter" },
      current_period_start: now - 3600, current_period_end: now + 86400 * 14,
      items: { data: [{ id: "si_1", price: { id: await stripePrice("starter", "base") } }, { id: "si_2", price: { id: await stripePrice("starter", "overage") } }] } };
    await event("1", "created", sub);
    await recordBillable({ clientId: C, kind: "outcome.lead", quantity: 41, idempotencyKey: "x" }); // 1,025 of 1,000
    const s = await getBillingState(C);
    assert.deepEqual([s.plan.code, s.currency, s.overageCredits, s.access.canRun], ["starter", "GBP", 0, false]);
    assert.match(s.access.reason, /Trial credits used/);
  });

  await t.test("plan change swaps both prices; a declined card changes nothing", async () => {
    declined = true;
    await assert.rejects(changeSubscription(C, { plan: "growth" }), /declined/);
    assert.equal((await getBillingState(C)).plan.code, "starter");
    declined = false;
    sub.status = "active";
    await changeSubscription(C, { plan: "growth" });
    assert.equal((await getBillingState(C)).plan.code, "growth");
    const held = sub.items.data.map((x: any) => x.price.id);
    assert.deepEqual(held, [await stripePrice("growth", "base"), await stripePrice("growth", "overage")]);
    const last = calls.at(-1)!.body;
    assert.deepEqual([last.get("proration_behavior"), last.get("payment_behavior")], ["always_invoice", "error_if_incomplete"]);
  });

  await t.test("calls are off until the add-on is bought, and off again after", async () => {
    process.env.MOCK_MODE = "false";
    try {
      assert.equal(await hasCallsAddon(C), false);
      await changeSubscription(C, { calls: true });
      assert.equal(await hasCallsAddon(C), true);
      assert.equal((await getBillingState(C)).plan.code, "growth", "the add-on is not mistaken for the plan");
      await changeSubscription(C, { calls: false });
      assert.equal(await hasCallsAddon(C), false);
    } finally { process.env.MOCK_MODE = "true"; }
  });

  await t.test("an older event, or the end of an older subscription, does not undo the present", async () => {
    await event("2", "updated", { ...sub, status: "past_due" }, now - 600);
    assert.equal((await getBillingState(C)).subStatus, "active");
    await event("3", "deleted", { ...sub, id: "sub_old" }, now + 60);
    assert.equal((await getBillingState(C)).subStatus, "active");
    await event("4", "deleted", sub, now + 61);
    assert.equal((await getBillingState(C)).plan.code, "free");
  });
});
