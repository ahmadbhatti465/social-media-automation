import assert from "node:assert/strict";
import { test } from "node:test";

import { engagementOf, nicheKeywords, rankPosts, relevanceOf, type ScorablePost } from "../lib/competitor-score";

const now = new Date("2026-12-21T12:00:00Z");
const daysAgo = (d: number) => new Date(now.getTime() - d * 86_400_000).toISOString();
const post = (id: string, comp: string, likes: number, caption = "", d = 1): ScorablePost => ({
  id, competitor_id: comp, caption, posted_at: daysAgo(d), likes, comments: 0, shares: 0, views: 0,
});

test("small account's breakout beats big account's ordinary post", () => {
  const posts = [
    post("b1", "big", 50_000), post("b2", "big", 52_000), post("b3", "big", 49_000),
    post("s1", "small", 100), post("s2", "small", 110), post("s3", "small", 900),
  ];
  const ranked = rankPosts(posts, [], now);
  assert.equal(ranked[0]!.post.id, "s3");
});

test("niche keywords raise rank for equal outliers", () => {
  const posts = [
    post("a1", "a", 100), post("a2", "a", 100), post("a3", "a", 500, "austin first time buyer tips"),
    post("c1", "c", 100), c2(), post("c3", "c", 500, "my cat video"),
  ];
  function c2() { return post("c2", "c", 100); }
  const ranked = rankPosts(posts, ["austin", "first time buyer"], now);
  assert.equal(ranked[0]!.post.id, "a3");
});

test("accounts with fewer than 3 posts get a neutral outlier, not infinity", () => {
  const ranked = rankPosts([post("x", "tiny", 1_000_000)], [], now);
  assert.equal(ranked[0]!.outlier, 1);
});

test("recency decays score", () => {
  const base = [post("o1", "k", 100, "", 1), post("o2", "k", 100, "", 1)];
  const ranked = rankPosts([...base, post("new", "k", 400, "", 1), post("old", "k", 400, "", 40)], [], now);
  assert.equal(ranked[0]!.post.id, "new");
});

test("hidden likes fall back to views; keywords parsed from brand", () => {
  assert.equal(engagementOf({ ...post("v", "c", 0), views: 1000 }), 20);
  assert.equal(relevanceOf("anything", []), 1);

  assert.ok(nicheKeywords({ city: "Austin", pillars: ["buyer education"] }).includes("austin"));
});

import { cleanIdea, untrusted } from "../lib/competitor-score";

test("cleanIdea coerces invalid LLM output instead of crashing the run", () => {
  const idea = cleanIdea({ type: "podcast", hook: "A".repeat(200), caption: "ok", platforms: ["myspace"] }, "education");
  assert.equal(idea!.type, "post");
  assert.equal(idea!.hook.length, 90);
  assert.deepEqual(idea!.platforms, ["instagram", "facebook"]);
  assert.equal(idea!.pillar, "education");
  assert.equal(cleanIdea({ hook: "", caption: "x" }, "p"), null);
  assert.equal(cleanIdea("nope", "p"), null);
});

test("untrusted() strips control characters and caps length", () => {
  assert.equal(untrusted("a\u0000b\n\n  c"), "a b c");
  assert.equal(untrusted("x".repeat(1000)).length, 400);
});
