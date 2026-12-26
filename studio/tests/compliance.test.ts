import assert from "node:assert/strict";
import test from "node:test";

import {
  checkDisclosures,
  checkRules,
  ensureDisclosures,
} from "../lib/compliance";
import { realEstate } from "../lib/industries/real-estate";
import type { Client } from "../lib/types";

const client = {
  id: "c1",
  slug: "demo-agent",
  name: "Jordan Ellis",
  timezone: "America/Chicago",
  status: "active",
  brand_json: { city: "Austin" },
  icp_json: {},
  offer: "",
  price_range: "$350k – $750k",
  brokerage: "Summit Realty",
  license_no: "TX-000000",
  country: "US",
  currency: "USD",
  content_language: "en",
  industry: "real-estate", postal_address: "",
  monthly_cost_cap_usd: 400,
  managed: false, created_at: new Date().toISOString(),
} satisfies Client;

test("fair housing rules catch steering language", () => {
  const cases = [
    "A family-friendly neighborhood near the park",
    "The safest neighborhood in Austin",
    "Perfect for young couples",
    "Great for a growing family",
    "Walk to church and the market",
    "The master bedroom is upstairs",
    "No Section 8 vouchers",
  ];
  for (const text of cases) {
    assert.ok(checkRules(text, client).length > 0, `expected a flag for: ${text}`);
  }
});

test("factual property copy passes the rule engine", () => {
  const clean = [
    "Three bedrooms, two baths, and a fenced backyard.",
    "Step-free entry and a two-car garage.",
    "Open house Saturday from 11 to 1.",
    "Primary bedroom with an ensuite and walk-in closet.",
  ];
  for (const text of clean) {
    assert.deepEqual(checkRules(text, client), [], `unexpected flag for: ${text}`);
  }
});

test("every banned term is represented in the rule set", () => {
  const terms = realEstate.rules(client).map((r) => r.term);
  assert.ok(terms.includes("family-friendly"));
  assert.ok(terms.length >= 10);
});

test("disclosure check requires brokerage, license and Equal Housing", () => {
  const flags = checkDisclosures("Just listed in Austin.", client);
  const terms = flags.map((f) => f.term).join(" ");
  assert.match(terms, /Equal Housing/);
  assert.match(terms, /license/);
  assert.match(terms, /brokerage/);
});

test("ensureDisclosures appends missing notices once and is idempotent", () => {
  const once = ensureDisclosures("Just listed.", client);
  assert.match(once, /Summit Realty/);
  assert.match(once, /TX-000000/);
  assert.match(once, /Equal Housing Opportunity/);

  const twice = ensureDisclosures(once, client);
  assert.equal(twice, once);

  const disclosures = checkDisclosures(once, client);
  assert.deepEqual(disclosures, []);
});

test("copy that already carries disclosures is left alone", () => {
  const text =
    "Great home. Summit Realty · Lic. TX-000000 · Equal Housing Opportunity";
  assert.equal(ensureDisclosures(text, client), text);
});
