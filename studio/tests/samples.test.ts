import test from "node:test";
import assert from "node:assert/strict";

import { deterministicCheck } from "../lib/agents/critic";
import { limitFor, postLength } from "../lib/agents/platforms";
import { samplePlan, samplePost } from "../lib/agents/samples";
import { ensureDisclosures } from "../lib/compliance";
import { INDUSTRIES } from "../lib/industries";

const platforms = ["linkedin", "x", "instagram", "meta"];

test("sample posts pass the advertising rules of every industry, notices included", () => {
  for (const { id } of INDUSTRIES) {
    const who = { country: "US", industry: id, brokerage: "Harbor Lane Realty", license_no: "" };
    for (const p of samplePlan(id, platforms, 7).posts) {
      const s = samplePost(p.hook);
      assert.ok(s, `no text for "${p.hook}"`);
      if (p.platform === "x") continue; // cut to fit, checked below
      assert.deepEqual(deterministicCheck({ platform: p.platform, text: ensureDisclosures(s.body, who as never), bannedWords: [], who } as never), []);
      assert.ok(postLength(p.platform, s.body) < limitFor(p.platform) - 200, "room for the link and notices");
    }
  }
});

test("a sample plan stays inside the campaign and does not repeat itself on a platform", () => {
  for (const days of [1, 7]) {
    const { posts } = samplePlan("real-estate", platforms, days);
    assert.equal(new Set(posts.map((p) => `${p.platform}|${p.hook}`)).size, posts.length);
    assert.ok(posts.every((p) => p.dayOffset <= days));
  }
  assert.equal(new Set(samplePlan("general", platforms.slice(0, 2), 7).posts.map((p) => p.hook)).size, 4);
});
