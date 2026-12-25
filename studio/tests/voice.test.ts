import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import test from "node:test";

import { withSources } from "../lib/agents/research";
import { nextRun, TASKS, tooLate } from "../lib/automation/schedule";
import { cleanTexts, FORM_TEXTS, textsOf } from "../lib/lead-form";
import { checkDestination, destinationOf, isRobot, newCode } from "../lib/links";
import { cosine, hashEmbed } from "../lib/memory";
import { bestPost, lastMonth, parseMonth, shift, type PostResult } from "../lib/results";
import { safeGet } from "../lib/runtime/safe-http";
import { decodeEntities, readHtml } from "../lib/voice/html";
import { worthLearning } from "../lib/voice/lessons";
import { normalizeSite, pickLinks } from "../lib/voice/site";

test("a page is read as a person would see it", () => {
  const p = readHtml(`<html><head><title>Crumb &amp; Co</title><meta name="description" content="Bread in Leeds"><style>p{color:red}</style></head>
    <body><nav><a href="/about">About</a></nav><script>var x = "<p>not text</p>";</script><!-- <p>hidden</p> -->
    <h1>We bake at 4&nbsp;am</h1><p>So that you <b>do not</b> have to.</p><p>So that you <b>do not</b> have to.</p><a href="/menu">Our menu</a></body></html>`);
  assert.equal(p.title, "Crumb & Co");
  assert.equal(p.description, "Bread in Leeds");
  assert.deepEqual(p.lines.map((l) => l.replace(/\s+/g, " ")), ["We bake at 4 am", "So that you do not have to.", "Our menu"]);
  assert.deepEqual(p.links.map((l) => l.href), ["/about", "/menu"]);
  // Turkish İ becomes two characters in lower case, which must not shift what is skipped.
  assert.deepEqual(readHtml(`<p>${"İ".repeat(50)}</p><script>bad()</script><p>iyi</p>`).lines, ["İ".repeat(50), "iyi"]);
  assert.equal(decodeEntities("&#x645;&#1585; &bogus; &#xD800;"), "مر &bogus;  ");
});

test("a hostile page cannot keep the reader busy", () => {
  const at = Date.now();
  for (const s of ["<svg>", "<", "<nav ", "<!--", "<a href=", "&#", "<p", "<title>"]) readHtml(s.repeat(Math.floor(1_000_000 / s.length)) + ">");
  assert.ok(Date.now() - at < 5000, `took ${Date.now() - at} ms`);
});

test("only telling pages of the same site are followed", () => {
  const base = new URL("https://www.crumb.example/");
  const links = ["/x/y/z", "/about-us", "https://crumb.example/menu#top", "https://evil.example/about", "/price.pdf", "/login", "javascript:alert(1)", "mailto:a@b.c", "/"].map((href) => ({ href, text: "" }));
  assert.deepEqual(pickLinks(base, { title: "", description: "", lines: [], links }), ["https://www.crumb.example/about-us", "https://crumb.example/menu", "https://www.crumb.example/x/y/z"]);
  assert.equal(normalizeSite("crumb.example").toString(), "https://crumb.example/");
  assert.throws(() => normalizeSite("not a site"));
});

test("safeGet refuses private addresses, including by name and after a redirect", async (t) => {
  const srv = http.createServer((req, res) => {
    if (req.url === "/away") { res.writeHead(302, { Location: "/ar" }); return res.end(); }
    if (req.url === "/loop") { res.writeHead(302, { Location: "/loop" }); return res.end(); }
    if (req.url === "/file") { res.writeHead(200, { "Content-Type": "application/pdf" }); return res.end("x"); }
    res.writeHead(200, { "Content-Type": "text/html; charset=windows-1256" });
    res.end(Buffer.from([0x3c, 0x70, 0x3e, 0xe3, 0xd1, 0x3c, 0x2f, 0x70, 0x3e])); // <p>مر</p>
  }).listen(0, "127.0.0.1");
  await new Promise((r) => srv.once("listening", r));
  t.after(() => srv.close());
  const at = (p: string) => new URL(`http://127.0.0.1:${(srv.address() as AddressInfo).port}${p}`);
  const html = { accept: /^text\/html/ };
  delete process.env.ALLOW_PRIVATE_HTTP_TOOLS;
  await assert.rejects(safeGet(at("/"), html), /https/);
  await assert.rejects(safeGet(new URL("https://127.0.0.1/"), html), /private/);
  await assert.rejects(safeGet(new URL("https://localhost/"), html), /internal/);
  process.env.ALLOW_PRIVATE_HTTP_TOOLS = "true";
  t.after(() => { delete process.env.ALLOW_PRIVATE_HTTP_TOOLS; });
  assert.deepEqual(readHtml((await safeGet(at("/away"), html)).text).lines, ["مر"], "redirect followed, encoding respected");
  await assert.rejects(safeGet(at("/loop"), html), /too many/);
  await assert.rejects(safeGet(at("/file"), html), /not a web page/);
});

test("an edit teaches only when it says something", () => {
  assert.equal(worthLearning("Come and try our new bread today", "Come and try our new bred today"), false, "a typo");
  assert.equal(worthLearning("Come and try our bread", "Come and try our bread https://a.example/x"), false, "a link");
  assert.equal(worthLearning("Amazing bread!!! 🎉🎉", "Amazing bread"), true, "the shouting went");
  assert.equal(worthLearning("Unlock the secret of sourdough", "We bake sourdough on Tuesdays"), true);
  assert.equal(worthLearning("خبز طازج كل صباح", "نخبز كل صباح في الرابعة ونفتح في السابعة"), true, "any alphabet");
  assert.equal(worthLearning("", "Something"), false);
});

test("only pages the search returned count as sources", () => {
  const found = [{ url: "https://a.example/1", title: "A", age: "" }];
  const t = withSources([{ title: "real", why: "", urls: ["https://a.example/1", "https://made-up.example"] }, { title: "invented", why: "", urls: ["https://made-up.example"] }], found);
  assert.deepEqual(t.map((x) => [x.title, x.sources.length]), [["real", 1]]);
});

test("memory search tells apart text that is not in Latin letters", () => {
  const q = hashEmbed("مواعيد تبييض الأسنان");
  assert.ok(cosine(q, hashEmbed("تبييض الأسنان في جلسة واحدة")) > cosine(q, hashEmbed("خبز طازج كل صباح")));
  assert.ok(cosine(hashEmbed("寿司の予約"), hashEmbed("寿司")) > 0);
});

test("links: destinations, tags and robots", () => {
  assert.equal(checkDestination("shop.example/offer"), "https://shop.example/offer");
  assert.equal(checkDestination("form"), "form");
  assert.equal(checkDestination(" "), "");
  for (const bad of ["http://shop.example", "javascript:alert(1)", "https://user:pw@shop.example", "localhost", "https://?"]) assert.throws(() => checkDestination(bad), Error, bad);
  const to = new URL(destinationOf({ code: "abc2345", target: "https://shop.example/o?utm_source=mine&x=1", platform: "x", slug: null })!);
  assert.equal(to.searchParams.get("utm_source"), "mine", "their own tag is kept");
  assert.equal(to.searchParams.get("studio_link"), "abc2345");
  assert.equal(destinationOf({ code: "a", target: "form", platform: "x", slug: null }), null, "a closed page leads nowhere");
  assert.match(newCode(), /^[a-z2-9]{7}$/);
  assert.ok(isRobot("") && isRobot("Twitterbot/1.0") && isRobot("WhatsApp/2.23") && isRobot("facebookexternalhit/1.1"));
  assert.ok(!isRobot("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 [LinkedInApp]") && !isRobot("Mozilla/5.0 (Linux; Android 15) Instagram 350.0"));
});

test("form texts: a translation that drops who the consent is for is not used", () => {
  const t = cleanTexts({ title: "اتصل بـ {business}", email_consent: "أوافق على الرسائل", call_consent: "", junk: "x", send: 5 });
  assert.deepEqual(Object.keys(t), ["title"]);
  assert.equal(textsOf({ texts: t }).email_consent, FORM_TEXTS.email_consent);
});

test("months follow the workspace's calendar; the monthly report comes on the 1st", () => {
  const now = new Date("2026-12-31T21:30:00Z"); // already January in Dubai
  assert.equal(parseMonth(undefined, "Asia/Dubai", now).key, "2027-01");
  assert.equal(lastMonth("Asia/Dubai", now).key, "2026-12");
  assert.equal(parseMonth("2031-01", "UTC", now).key, "2026-12", "no future months");
  assert.equal(shift({ year: 2026, month: 1, key: "2026-01" }, -1).key, "2025-12");
  assert.equal(nextRun("monthly", "Asia/Dubai", new Date("2026-02-01T03:59:00Z")).toISOString(), "2026-02-01T04:00:00.000Z");
  assert.equal(nextRun("monthly", "Asia/Dubai", new Date("2026-02-01T04:00:00Z")).toISOString(), "2026-03-01T04:00:00.000Z");
  assert.equal(nextRun("monthly", "America/New_York", new Date("2026-12-01T13:00:00Z")).toISOString(), "2027-01-01T13:00:00.000Z");
  assert.equal(tooLate("monthly", new Date("2026-02-01T04:00:00Z"), new Date("2026-02-02T04:00:00Z")), false, "a day's outage does not cost the month's report");
  assert.ok(TASKS.monthly.label);
});

test("the best post is the one that brought leads, not the loudest", () => {
  const p = (id: string, leads: number, visits: number, engagements: number): PostResult => ({ id, goal_id: "g", platform: "x", hook: id, scheduled_at: new Date(), tracked: true, visits, leads, booked: 0, impressions: 0, engagements });
  assert.equal(bestPost([p("loud", 0, 3, 900), p("quiet", 1, 2, 4)])!.id, "quiet");
  assert.equal(bestPost([p("quiet", 1, 2, 4)])!.why, "1 lead, 2 visits, 4 reactions");
  assert.equal(bestPost([p("nothing", 0, 0, 0)]), null);
});
