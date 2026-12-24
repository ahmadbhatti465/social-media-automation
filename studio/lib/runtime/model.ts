import Anthropic from "@anthropic-ai/sdk";

import { LLM_MOCK, MODEL } from "../llm";

export interface ModelTool { name: string; description: string; input_schema: Record<string, any> }
export interface ModelTurn {
  content: any[];                 // content blocks exactly as returned (replayed verbatim next turn)
  stopReason: string;
  usage: { tokensIn: number; tokensOut: number };
  refusalCategory?: string;
}

let client: Anthropic | null = null;

/**
 * One assistant turn. Manual tool loop (we own persistence and approvals):
 * tool_choice stays `auto`; content blocks, including any thinking blocks, are
 * stored verbatim and replayed unchanged.
 */
export async function nextTurn(i: {
  system: string; model: string; tools: ModelTool[]; messages: any[]; runInput: any; maxTokens?: number;
}): Promise<ModelTurn> {
  if (LLM_MOCK) {
    if (process.env.NODE_ENV === "production" && process.env.MOCK_MODE !== "true") throw new Error("ANTHROPIC_API_KEY is required in production");
    return mockTurn(i.messages, i.runInput);
  }
  // Audit M5: bound every call so a single turn cannot outlive the run lock
  // (10 min). With one retry the worst case (~2×120s) stays well under the lease,
  // so the row lock is never released while a step is still in flight.
  client ??= new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY, timeout: 120_000, maxRetries: 1 });
  const res = await client.messages.create({
    model: i.model || MODEL,
    max_tokens: i.maxTokens ?? 4096,
    system: i.system,
    ...(i.tools.length ? { tools: i.tools as Anthropic.Tool[] } : {}),
    messages: i.messages as Anthropic.MessageParam[],
  });
  return {
    content: res.content as any[],
    stopReason: res.stop_reason ?? "end_turn",
    usage: { tokensIn: res.usage.input_tokens, tokensOut: res.usage.output_tokens },
    refusalCategory: (res as any).stop_details?.category ?? undefined,
  };
}

/**
 * Deterministic stand-in used in mock mode: follows `input.mock_script`
 * ([{tool, input}, …]) one entry per assistant turn, then finishes. This makes
 * the whole runtime (approvals, billing, resume) testable without an API key.
 */
function mockTurn(messages: any[], runInput: any): ModelTurn {
  const script: { tool: string; input?: unknown }[] = Array.isArray(runInput?.mock_script) ? runInput.mock_script : [];
  const turn = messages.filter((m) => m.role === "assistant").length;
  const usage = { tokensIn: 0, tokensOut: 0 };
  const step = script[turn];
  if (!step) return { content: [{ type: "text", text: `Mock run complete: ${String(runInput?.instruction ?? "").slice(0, 200)}` }], stopReason: "end_turn", usage };
  return {
    content: [{ type: "tool_use", id: `toolu_mock_${turn}`, name: step.tool, input: step.input ?? {} }],
    stopReason: "tool_use", usage,
  };
}
