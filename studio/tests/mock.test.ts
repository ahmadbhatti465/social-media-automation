import assert from "node:assert/strict";
import test from "node:test";

import * as mock from "../lib/mock";
import type { Client, Lead } from "../lib/types";

function lead(overrides: Partial<Lead> = {}): Lead {
  return {
    id: "l1",
    client_id: "c1",
    source: "website",
    business_name: "",
    contact_name: "Marcus Reed",
    email: "marcus@example.com",
    phone: "+15125550142",
    website: "",
    city: "Austin",
    address: "",
    score: 0,
    score_reasons: [],
    status: "new",
    owner_id: null,
    consent_basis: "form opt-in",
    dnc_at: null,
    notes: "",
    last_contact_at: null,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    ...overrides,
  };
}

const client = {
  id: "c1",
  slug: "demo-agent",
  name: "Jordan Ellis",
  brand_json: { city: "Austin", neighborhoods: ["Mueller"] },
  country: "US", currency: "USD", content_language: "en", industry: "real-estate",
} as unknown as Client;

test("lead scoring rewards intent signals", () => {
  const plain = mock.scoreLead(lead({ source: "purchased_list", notes: "" }));
  const hot = mock.scoreLead(
    lead({
      source: "referral",
      notes: "Pre-approved, timeline is 60 days, wants a showing",
    }),
  );
  assert.ok(hot.score > plain.score, `${hot.score} should beat ${plain.score}`);
  assert.ok(hot.reasons.includes("referral"));
  assert.ok(hot.reasons.includes("pre-approved"));
});

test("scores stay inside 0–99", () => {
  const max = mock.scoreLead(
    lead({
      source: "referral",
      notes: "Pre-approved timeline closing this month, very detailed inquiry notes",
    }),
  );
  assert.ok(max.score <= 99);
  assert.ok(max.score >= 0);
});

test("mock copy includes compliance disclosures only at publish time", () => {
  const idea = mock.ideas(client, 1)[0]!;
  const copy = mock.copy(client, idea);
  assert.equal(copy.caption, idea.caption);
  assert.ok(copy.hashtags.default.length >= 3);
  assert.ok(copy.hashtags.instagram.length >= copy.hashtags.x.length);
});

test("mock ideas respect the requested count and never exceed the pool", () => {
  assert.equal(mock.ideas(client, 3).length, 3);
  assert.equal(mock.ideas(client, 99).length, 6);
  assert.equal(mock.ideas(client, 0).length, 1);
});

test("call summary detects a booked appointment", () => {
  const booked = mock.summarize("They asked for a showing on Saturday, booked it.");
  assert.equal(booked.outcome, "booked");

  const other = mock.summarize("They said they will think about it and call back.");
  assert.equal(other.outcome, "callback");
});

test("listing copy carries price and address in the listing's own units", () => {
  const copy = mock.listingCopy(client, { address: "88 Maple Ridge Dr", price: 629000, currency: "USD", beds: 4, baths: 2.5, size: 2450, size_unit: "sqft" });
  assert.match(copy.caption, /88 Maple Ridge Dr/);
  assert.match(copy.caption, /\$629,000/);
  assert.match(copy.caption, /2,450 sq ft/);
  assert.ok(copy.hashtags.length >= 3);
});

test("listing copy leaves the size out when it was not given", () => {
  const copy = mock.listingCopy(client, { address: "88 Maple Ridge Dr", price: 629000, currency: "USD", beds: 4, baths: 2.5, size: 0, size_unit: "sqft" });
  for (const text of [copy.caption, copy.gbp_post, copy.marketplace]) assert.doesNotMatch(text, /sq ft|, \.|\. \./);
});
