import assert from "node:assert/strict";
import test from "node:test";

test("reviewCompliance fails closed when the LLM review errors", async () => {
  // Set env before importing so MOCK_MODE evaluates to false.
  process.env.OPENAI_API_KEY = "test-key";
  process.env.MOCK_MODE = "false";

  const { reviewCompliance } = await import("../lib/ai");

  const originalFetch = globalThis.fetch;
  // Force the OpenAI SDK call to throw so we land in the catch block.
  globalThis.fetch = () => {
    throw new Error("upstream LLM unavailable");
  };

  try {
    const result = await reviewCompliance("some marketing copy", { country: "US", industry: "real-estate" });
    assert.equal(result.passed, false);
    assert.ok(
      result.flags.some((f) => f.term === "compliance review unavailable"),
      "expected a compliance review unavailable flag",
    );
  } finally {
    globalThis.fetch = originalFetch;
    delete process.env.OPENAI_API_KEY;
    delete process.env.MOCK_MODE;
  }
});
