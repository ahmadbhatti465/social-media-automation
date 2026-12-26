import assert from "node:assert/strict";
import test from "node:test";

import { brandContext } from "../lib/ai";
import { deterministicCheck, hasWord } from "../lib/agents/critic";
import { clip, postLength } from "../lib/agents/platforms";
import { checkDisclosures, checkRules, ensureDisclosures } from "../lib/compliance";
import { area, fmtDate, fmtDateTime, money, usd } from "../lib/format";
import { INDUSTRIES, packFor, workspaceLabel } from "../lib/industries";
import { COUNTRIES, countryOf, guessPlace, LANGUAGES, localeFor } from "../lib/locale";
import * as mock from "../lib/mock";
import { pillarsFor, readProfile } from "../lib/profile";
import { prompt } from "../lib/prompts";
import { isTimeZone } from "../lib/time";
import type { Client } from "../lib/types";

const bakery = {
  id: "b", slug: "crumb", name: "Crumb Bakery", brokerage: "Crumb Bakery", timezone: "Europe/London", status: "active", license_no: "",
  brand_json: { city: "Leeds" }, icp_json: {}, offer: "", price_range: "", monthly_cost_cap_usd: 400, created_at: "",
  country: "GB", currency: "GBP", content_language: "en", industry: "general", managed: false, postal_address: "",
} satisfies Client;
const clinic: Client = { ...bakery, name: "Noor Clinic", brokerage: "", brand_json: { city: "Dubai" }, country: "AE", currency: "AED", content_language: "ar", timezone: "Asia/Dubai" };
const agent: Client = { ...bakery, name: "Jordan Ellis", brokerage: "Summit Realty", license_no: "TX-1", country: "US", currency: "USD", industry: "real-estate" };

test("every country has a real name, currency, time zone and language", () => {
  assert.ok(COUNTRIES.length > 100);
  assert.equal(new Set(COUNTRIES.map((c) => c.code)).size, COUNTRIES.length);
  const currencies = new Set(Intl.supportedValuesOf("currency"));
  for (const c of COUNTRIES) {
    assert.notEqual(c.name, c.code, c.code);
    assert.ok(currencies.has(c.currency), `${c.code} ${c.currency}`);
    assert.ok(isTimeZone(c.timezone), `${c.code} ${c.timezone}`);
    assert.ok(LANGUAGES.some((l) => l.code === c.language && l.name !== l.code), `${c.code} ${c.language}`);
  }
});

test("a general business never meets Fair Housing; US real estate still does", () => {
  const text = "A family-friendly bakery, perfect for families, close to church.";
  assert.deepEqual(checkRules(text, bakery), []);
  assert.deepEqual(checkDisclosures(text, bakery), []);
  assert.equal(ensureDisclosures(text, bakery), text);
  assert.ok(checkRules(text, agent).length >= 2);
  assert.match(ensureDisclosures("Just listed.", agent), /Summit Realty · Lic\. TX-1 · Equal Housing Opportunity/);
  assert.doesNotMatch(brandContext(bakery) + brandContext(clinic), /housing|brokerage|license/i);
  for (const i of mock.ideas(bakery, 9)) assert.doesNotMatch(JSON.stringify(i), /home|house|buyer|seller|realt/i);
});

test("real estate outside the US keeps the agent's details but not the US notice", () => {
  const uk = { ...agent, country: "GB" };
  assert.equal(ensureDisclosures("Just listed.", uk), "Just listed.\n\nSummit Realty · Lic. TX-1");
  assert.deepEqual(checkRules("The master bedroom is upstairs", uk), []);
  assert.ok(checkRules("English-speaking tenants only, no kids", uk).length === 2);
});

test("misleading promises are flagged for everyone", () => {
  for (const who of [bakery, clinic, agent]) assert.equal(checkRules("Guaranteed results in a week!", who)[0]?.term, "guaranteed results");
});

test("the writing brief names the language, country and currency", () => {
  const brief = brandContext(clinic);
  assert.match(brief, /in Arabic/);
  assert.match(brief, /United Arab Emirates/);
  assert.match(brief, /currency AED/);
});

test("every prompt a pack names exists", async () => {
  for (const p of INDUSTRIES) for (const who of [bakery, agent]) {
    for (const f of [...Object.values(p.prompts), p.review(who).prompt]) assert.ok((await prompt(f)).length > 200, f);
  }
});

test("money and dates follow the workspace", () => {
  const at = "2026-03-04T21:30:00Z";
  assert.equal(money(1200, bakery), "£1,200");
  assert.match(money(1200, clinic), /AED\s?1,200/);
  assert.equal(usd(1200, bakery), "US$1,200");
  assert.equal(usd(1200, agent), "$1,200");
  assert.equal(fmtDate(at, bakery), "4 Mar");
  assert.equal(fmtDate(at, clinic), "5 Mar", "already tomorrow in Dubai");
  assert.match(fmtDateTime(at, { country: "SA", timezone: "Asia/Riyadh" }), /5 Mar/, "Gregorian, Western digits");
  assert.equal(area(120, "sqm", { country: "DE" }), "120 m²");
  assert.equal(localeFor("XX"), "en-US");
});

test("banned words work in any alphabet", () => {
  assert.ok(hasWord("Das ist günstig!", "günstig"));
  assert.ok(!hasWord("Das ist kostengünstig", "günstig"));
  assert.ok(hasWord("عرض خاص اليوم", "خاص"));
  assert.ok(!hasWord("المعرض مفتوح", "عرض"));
  assert.ok(hasWord("本日限定セール中です", "セール"), "no spaces between words");
  assert.ok(!hasWord("anything", "  "));
});

test("X counts Japanese and emoji as two, Arabic as one", () => {
  assert.equal(postLength("x", "abc"), 3);
  assert.equal(postLength("x", "日本"), 4);
  assert.equal(postLength("x", "عرض"), 3);
  assert.equal(postLength("linkedin", "日本"), 2);
  const cut = clip("x", "日".repeat(200));
  assert.equal(postLength("x", cut), 280);
  assert.deepEqual(deterministicCheck({ platform: "x", text: cut, bannedWords: [], who: bakery }), []);
  assert.equal(deterministicCheck({ platform: "x", text: "日".repeat(141), bannedWords: [], who: bakery }).length, 1);
});

test("signup profile: country and industry are required, the rest has a default", () => {
  assert.deepEqual(readProfile({ country: "AE", industry: "general" }), { country: "AE", currency: "AED", content_language: "ar", industry: "general", timezone: "Asia/Dubai" });
  assert.equal(readProfile({ country: "US", industry: "general", timezone: "America/Denver" }).timezone, "America/Denver");
  assert.equal(readProfile({ country: "US", industry: "general", timezone: "Mars/Base" }).timezone, "America/New_York");
  assert.throws(() => readProfile({ industry: "general" }), /country/);
  assert.throws(() => readProfile({ country: "GB", industry: "piracy" }), /business/);
  assert.throws(() => readProfile({ country: "GB", industry: "general", content_language: "xx" }), /language/);
  assert.equal(countryOf("KP"), undefined);
});

test("the browser's language only suggests", () => {
  assert.deepEqual(guessPlace("en-GB,en;q=0.9"), { country: "GB", language: "en" });
  assert.deepEqual(guessPlace("de-AT"), { country: "AT", language: "de" });
  assert.deepEqual(guessPlace("zh-TW"), { country: "TW", language: "zh-Hant" });
  assert.deepEqual(guessPlace(null), { country: "", language: "en" });
  assert.deepEqual(guessPlace("%%%"), { country: "", language: "en" });
});

test("changing industry swaps untouched topics and keeps the customer's own", () => {
  assert.deepEqual(pillarsFor("general", packFor("real-estate").pillars, "real-estate"), packFor("general").pillars);
  assert.deepEqual(pillarsFor("general", ["sourdough"], "real-estate"), ["sourdough"]);
  assert.equal(workspaceLabel(bakery), "Crumb Bakery");
  assert.equal(workspaceLabel(agent), "Jordan Ellis · Summit Realty");
});
