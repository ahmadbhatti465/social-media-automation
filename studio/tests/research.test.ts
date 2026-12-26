/** Live research against a stand-in for the Claude API: what is sent, what is counted, and what happens when search is off. */
import assert from "node:assert/strict";
import test from "node:test";

process.env.MOCK_MODE = "false";
process.env.ANTHROPIC_API_KEY = "test-key";
process.env.ANTHROPIC_MODEL = "claude-sonnet-5-6";

const sent: any[] = [];
let replies: ((body: any) => { status?: number; body: unknown })[] = [];
globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
  const u = url instanceof Request ? url.url : String(url);
  if (!u.startsWith("https://api.anthropic.com/")) throw new Error(`unexpected request to ${u}`);
  const body = JSON.parse(String(init?.body));
  sent.push(body);
  const r = replies.shift()!(body);
  return new Response(JSON.stringify(r.body), { status: r.status ?? 200, headers: { "content-type": "application/json" } });
}) as typeof fetch;

const reply = (content: unknown[], stop = "end_turn", searches = 1) => () => ({ body: { id: "m", type: "message", role: "assistant", model: "claude-sonnet-5-6", content, stop_reason: stop, usage: { input_tokens: 1000, output_tokens: 100, server_tool_use: { web_search_requests: searches } } } });
const results = (...urls: string[]) => ({ type: "web_search_tool_result", tool_use_id: "s", content: urls.map((url) => ({ type: "web_search_result", url, title: `T ${url}`, encrypted_content: "e", page_age: null })) });
const answer = (topics: unknown[]) => ({ type: "text", text: JSON.stringify({ topics }) });
const bad = (message: string) => () => ({ status: 400, body: { type: "error", error: { type: "invalid_request_error", message } } });
const clinic = { country: "AE", timezone: "Asia/Dubai", content_language: "ar", industry: "general" };
const ask = { topic: "Teeth whitening", platforms: ["instagram"] };

test("live research", async (t) => {
  const { researchTopics } = await import("../lib/agents/research");
  t.beforeEach(() => { sent.length = 0; });

  await t.test("goes on after a pause, keeps only real sources, and counts the searches", async () => {
    replies = [
      reply([{ type: "text", text: "Let me look {here}." }, results("https://a.example/1")], "pause_turn"),
      reply([results("https://b.example/2"), answer([{ title: "Real", why: "w", urls: ["https://a.example/1", "https://invented.example"] }, { title: "No source", why: "w", urls: [] }])]),
    ];
    const { output, usage } = await researchTopics(clinic, ask);
    assert.equal(output.source, "web");
    assert.deepEqual(output.topics.map((x) => [x.title, x.sources.map((s) => s.url)]), [["Real", ["https://a.example/1"]]]);
    assert.equal(sent[0].tools[0].type, "web_search_20250305");
    assert.deepEqual(sent[0].tools[0].user_location, { type: "approximate", country: "AE", timezone: "Asia/Dubai" });
    assert.equal(sent[1].messages.at(-1).role, "assistant", "the paused turn is handed back");
    assert.equal(usage.tokensIn, 2000);
    assert.ok(Math.abs(usage.costUsd - (2 * (1000 * 2 + 100 * 10) / 1e6 + 0.02)) < 1e-9, String(usage.costUsd));
  });

  await t.test("a country the API does not take is left out, not fatal", async () => {
    replies = [bad("tools.0.user_location.country: unsupported"), reply([results("https://a.example/1"), answer([{ title: "R", why: "w", urls: ["https://a.example/1"] }])])];
    assert.equal((await researchTopics(clinic, ask)).output.source, "web");
    assert.equal(sent[1].tools[0].user_location, undefined);
  });

  await t.test("with search switched off it says that the ideas are not from today's web", async () => {
    replies = [bad("web search is not enabled for this organization"), reply([answer([{ title: "Evergreen", why: "w" }])], "end_turn", 0)];
    const { output } = await researchTopics(clinic, ask);
    assert.equal(output.source, "model_knowledge");
    assert.match(output.note, /not available/);
    assert.equal(sent[1].tools, undefined);
  });

  await t.test("an answer without one real source is not shown as research, and is still paid for", async () => {
    replies = [reply([results(), answer([{ title: "Made up", why: "w", urls: ["https://invented.example"] }])]), reply([answer([{ title: "Evergreen", why: "w" }])], "end_turn", 0)];
    const { output, usage } = await researchTopics(clinic, ask);
    assert.equal(output.source, "model_knowledge");
    assert.equal(usage.tokensIn, 2000);
    assert.ok(usage.costUsd > 0.01);
  });
});
