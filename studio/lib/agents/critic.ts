import { z } from "zod";
import { completeJson } from "../llm";
import { limitFor } from "./platforms";

export interface CriticInput {
  platform: string;
  text: string;
  bannedWords: string[];
  tone?: string;
}
export interface CriticResult {
  passed: boolean;
  issues: string[];
}

/** Deterministic checks: banned words (whole-word, case-insensitive) and length. */
export function deterministicCheck(i: CriticInput): string[] {
  const issues: string[] = [];
  const max = limitFor(i.platform);
  if (i.text.length > max) issues.push(`over ${i.platform} limit (${i.text.length}/${max})`);
  if (!i.text.trim()) issues.push("empty post");
  for (const w of i.bannedWords) {
    const esc = w.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    if (esc && new RegExp(`(^|\\W)${esc}(\\W|$)`, "i").test(i.text)) issues.push(`banned word: ${w}`);
  }
  return issues;
}

const ReviewSchema = z.object({ passed: z.boolean(), issues: z.array(z.string()).default([]) });

/** Deterministic rules first; LLM tone/factuality review only if those pass. Fails closed on LLM error. */
export async function critique(i: CriticInput): Promise<CriticResult & { usage?: import("../llm").LlmUsage }> {
  const issues = deterministicCheck(i);
  if (issues.length) return { passed: false, issues };
  try {
    const { value, usage } = await completeJson({
      system: "You are a brand compliance critic. Flag off-tone copy and unverifiable or invented factual claims (statistics, awards, guarantees).",
      instruction: `Review this ${i.platform} post against the tone "${i.tone ?? "on-brand, professional"}". Return {"passed": boolean, "issues": string[]}.`,
      data: { post: i.text },
      schema: ReviewSchema,
      mock: () => ({ passed: true, issues: [] }),
      maxTokens: 400,
    });
    return { passed: value.passed, issues: value.issues ?? [], usage };
  } catch (e) {
    return { passed: false, issues: [`critic unavailable: ${(e as Error).message}`] };
  }
}
