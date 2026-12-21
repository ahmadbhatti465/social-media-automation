import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";

process.env.LINKEDIN_CLIENT_ID = "li-id"; process.env.LINKEDIN_CLIENT_SECRET = "li-secret";
process.env.X_CLIENT_ID = "x-id"; process.env.X_CLIENT_SECRET = "x-secret";
process.env.META_APP_ID = "m-id"; process.env.META_APP_SECRET = "m-secret";
process.env.APP_URL = "https://app.example.com";
delete process.env.REDIS_URL;

import { acquire, penalize, resetBuckets, step } from "../lib/platforms/bucket";
import { signState, verifyState, newPkce } from "../lib/platforms/oauth";
import { escapeLinkedIn, linkedin } from "../lib/platforms/linkedin";
import { x } from "../lib/platforms/x";
import { metaAdapter } from "../lib/platforms/meta";
import { parseRetryAfterMs } from "../lib/platforms/http";
import { RateLimitedError } from "../lib/agents/retry";
import { PlatformError, type Connection } from "../lib/platforms/types";
import { cosine, hashEmbed } from "../lib/memory";

const conn = (platform: Connection["platform"], extra: Partial<Connection> = {}): Connection => ({
  clientId: "c1", platform, accountRef: "acct", accessToken: "tok", refreshToken: "ref", expiresAt: null, scopes: [], meta: {}, ...extra,
});

type Call = { url: string; init?: RequestInit };
function mockFetch(t: TestContext, handler: (c: Call) => Response | Promise<Response>) {
  const calls: Call[] = [];
  t.mock.method(globalThis, "fetch", async (url: string | URL, init?: RequestInit) => {
    const c = { url: String(url), init };
    calls.push(c);
    return handler(c);
  });
  return calls;
}
const json = (b: unknown, init: ResponseInit = {}) => new Response(JSON.stringify(b), { status: 200, headers: { "content-type": "application/json" }, ...init });

test("token bucket: refills over time, blocks when empty, honors penalties", () => {
  const spec = { capacity: 2, refillPerSec: 1 };
  let s = step(undefined, spec, 0); assert.equal(s.wait, 0);
  s = step(s.next, spec, 0); assert.equal(s.wait, 0);
  s = step(s.next, spec, 0); assert.equal(s.wait, 1000); // empty: wait for one token
  s = step(s.next, spec, 1000); assert.equal(s.wait, 0); // refilled
  const blocked = step({ tokens: 2, ts: 0, blockUntil: 5000 }, spec, 1000);
  assert.equal(blocked.wait, 4000);
});

test("acquire sleeps for short waits and throws RateLimitedError for long ones", async () => {
  resetBuckets();
  let clock = 0;
  const sleeps: number[] = [];
  const opts = { now: () => clock, sleep: async (ms: number) => { sleeps.push(ms); clock += ms; } };
  const spec = { capacity: 1, refillPerSec: 1 };
  await acquire("k", spec, opts);
  await acquire("k", spec, opts); // must wait ~1s
  assert.deepEqual(sleeps, [1000]);
  await penalize("k", 120_000, clock);
  await assert.rejects(acquire("k", spec, opts), (e) => e instanceof RateLimitedError && (e.retryAfterMs ?? 0) > 100_000);
  resetBuckets();
});

test("Retry-After parsing: seconds, HTTP date, X reset header, default", () => {
  const h = (o: Record<string, string>) => new Response("", { headers: o });
  assert.equal(parseRetryAfterMs(h({ "retry-after": "30" })), 30_000);
  assert.equal(parseRetryAfterMs(h({ "retry-after": new Date(10_000).toUTCString() }), 0), 10_000);
  assert.equal(parseRetryAfterMs(h({ "x-rate-limit-reset": "100" }), 40_000), 60_000);
  assert.equal(parseRetryAfterMs(h({})), 60_000);
});

test("OAuth state is signed, expiring and tamper-proof; PKCE challenge matches verifier", () => {
  const s = { clientId: "c", userId: "u", platform: "x", nonce: "n", exp: Date.now() + 60_000 };
  const tok = signState(s);
  assert.deepEqual(verifyState(tok), s);
  assert.equal(verifyState(tok.replace(/.$/, (c) => (c === "A" ? "B" : "A"))), null);
  assert.equal(verifyState(tok, Date.now() + 120_000), null);
  const [body, sig] = tok.split(".");
  const forged = Buffer.from(JSON.stringify({ ...s, clientId: "other" })).toString("base64url");
  assert.equal(verifyState(`${forged}.${sig}`), null);
  assert.ok(body);
  const { verifier, challenge } = newPkce();
  assert.equal(challenge, require("node:crypto").createHash("sha256").update(verifier).digest("base64url"));
});

test("LinkedIn: escapes reserved characters but keeps hashtags", () => {
  assert.equal(escapeLinkedIn("Save (20%) @ home_#1 [now] #growth"), "Save \\(20%\\) \\@ home\\_#1 \\[now\\] #growth");
});

test("LinkedIn publish: REST payload, versions header, id from x-restli-id", async (t) => {
  const calls = mockFetch(t, () => new Response("", { status: 201, headers: { "x-restli-id": "urn:li:share:123" } }));
  const r = await linkedin.publish(conn("linkedin", { meta: { urn: "urn:li:person:abc" } }), { text: "Hello (world)", idempotencyKey: "k" });
  assert.equal(r.externalId, "urn:li:share:123");
  const body = JSON.parse(String(calls[0].init!.body));
  assert.equal(body.author, "urn:li:person:abc");
  assert.equal(body.commentary, "Hello \\(world\\)");
  assert.equal(body.lifecycleState, "PUBLISHED");
  const h = calls[0].init!.headers as Record<string, string>;
  assert.equal(h["Authorization"], "Bearer tok");
  assert.ok(h["LinkedIn-Version"]);
});

test("X publish: POST /2/tweets with bearer; no id in response is flagged outcome-unknown", async (t) => {
  let calls = mockFetch(t, () => json({ data: { id: "999" } }));
  const r = await x.publish(conn("x"), { text: "hi", idempotencyKey: "k" });
  assert.equal(r.externalId, "999");
  assert.match(calls[0].url, /api\.x\.com\/2\/tweets$/);
  assert.deepEqual(JSON.parse(String(calls[0].init!.body)), { text: "hi" });
  t.mock.restoreAll();
  calls = mockFetch(t, () => json({}));
  await assert.rejects(x.publish(conn("x"), { text: "hi", idempotencyKey: "k" }), (e: PlatformError) => e.opts.outcomeUnknown === true);
});

test("429 on publish becomes RateLimitedError and blocks the bucket; 5xx on write is never retryable", async (t) => {
  resetBuckets();
  mockFetch(t, () => new Response("slow down", { status: 429, headers: { "retry-after": "90" } }));
  await assert.rejects(x.publish(conn("x", { clientId: "rl" }), { text: "a", idempotencyKey: "k" }), (e) => e instanceof RateLimitedError && e.retryAfterMs === 90_000);
  // the penalty is shared: the next call fails fast without hitting the network
  t.mock.restoreAll();
  const calls = mockFetch(t, () => json({ data: { id: "1" } }));
  await assert.rejects(x.publish(conn("x", { clientId: "rl" }), { text: "b", idempotencyKey: "k" }), RateLimitedError);
  assert.equal(calls.length, 0);
  resetBuckets();
  t.mock.restoreAll();
  mockFetch(t, () => new Response("boom", { status: 503 }));
  await assert.rejects(x.publish(conn("x", { clientId: "w" }), { text: "c", idempotencyKey: "k" }), (e: PlatformError) => e.retryable === false && e.opts.outcomeUnknown === true);
  resetBuckets();
});

test("X metrics sum engagement and fall back when non-public metrics are forbidden", async (t) => {
  let n = 0;
  mockFetch(t, ({ url }) => {
    n++;
    if (url.includes("non_public_metrics")) return new Response("forbidden", { status: 403 });
    return json({ data: { public_metrics: { impression_count: 1000, like_count: 10, retweet_count: 2, reply_count: 3, quote_count: 1, bookmark_count: 4 } } });
  });
  const m = await x.metrics(conn("x", { clientId: "m1" }), "1");
  assert.equal(n, 2);
  assert.equal(m.impressions, 1000);
  assert.equal(m.engagements, 20);
  assert.ok(m.partial.includes("clicks") && m.partial.includes("reach"));
  resetBuckets();
});

test("Meta: Facebook feed post, Instagram two-step publish, replies use the right edge", async (t) => {
  const calls = mockFetch(t, ({ url }) => {
    if (url.includes("status_code")) return json({ status_code: "FINISHED" });
    if (url.endsWith("/media")) return json({ id: "creation1" });
    if (url.endsWith("/media_publish")) return json({ id: "igmedia1" });
    return json({ id: "page_1_post" });
  });
  const fb = metaAdapter("meta");
  const r1 = await fb.publish(conn("meta", { clientId: "f", accountRef: "page1" }), { text: "hello", idempotencyKey: "k" });
  assert.equal(r1.externalId, "page_1_post");
  assert.match(calls[0].url, /\/page1\/feed$/);
  const igA = metaAdapter("instagram");
  await assert.rejects(igA.publish(conn("instagram", { clientId: "f", accountRef: "ig1" }), { text: "x", idempotencyKey: "k" }), /need an image/);
  const r2 = await igA.publish(conn("instagram", { clientId: "f", accountRef: "ig1" }), { text: "cap", mediaUrl: "https://app.example.com/a.jpg", idempotencyKey: "k" });
  assert.equal(r2.externalId, "igmedia1");
  await fb.reply(conn("meta", { clientId: "f" }), "p", "cm1", "thanks");
  await igA.reply(conn("instagram", { clientId: "f" }), "p", "cm2", "thanks");
  assert.ok(calls.some((c) => c.url.endsWith("/cm1/comments")));
  assert.ok(calls.some((c) => c.url.endsWith("/cm2/replies")));
  assert.equal((calls[0].init!.headers as Record<string, string>).Authorization, "Bearer tok"); // token not in URL
  assert.ok(!calls.some((c) => c.url.includes("access_token")));
  resetBuckets();
});

test("OAuth auth URLs: X uses PKCE S256, LinkedIn/Meta carry state and redirect", () => {
  const p = { state: "st", redirectUri: "https://app.example.com/cb", codeChallenge: "chal" };
  const xu = new URL(x.authUrl(p));
  assert.equal(xu.searchParams.get("code_challenge_method"), "S256");
  assert.equal(xu.searchParams.get("code_challenge"), "chal");
  assert.match(xu.searchParams.get("scope")!, /tweet\.write/);
  const lu = new URL(linkedin.authUrl(p));
  assert.equal(lu.searchParams.get("state"), "st");
  assert.match(lu.searchParams.get("scope")!, /w_member_social/);
  const mu = new URL(metaAdapter("instagram").authUrl(p));
  assert.match(mu.searchParams.get("scope")!, /instagram_content_publish/);
  assert.doesNotMatch(new URL(metaAdapter("meta").authUrl(p)).searchParams.get("scope")!, /instagram/);
});

test("hash embeddings: deterministic, normalised, and topical text scores higher", () => {
  const a = hashEmbed("our pricing is simple and transparent for small teams");
  assert.deepEqual(a, hashEmbed("our pricing is simple and transparent for small teams"));
  assert.ok(Math.abs(Math.sqrt(a.reduce((s, v) => s + v * v, 0)) - 1) < 1e-9);
  const q = hashEmbed("how does pricing work for teams");
  assert.ok(cosine(q, a) > cosine(q, hashEmbed("sunset photos of the beach in autumn")));
  assert.equal(cosine([1, 0], [1, 0, 0]), 0);
});
