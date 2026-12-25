import { z } from "zod";
import { completeJson } from "../llm";
import { checkRules } from "../compliance";
import { packFor } from "../industries";
import type { Subject } from "../industries/types";
import { limitFor, postLength } from "./platforms";

export interface CriticInput {
  platform: string;
  text: string;
  bannedWords: string[];
  /** The workspace: its country and industry decide which advertising rules apply. */
  who: Subject;
  tone?: string;
}
export interface CriticResult {
  passed: boolean;
  issues: string[];
}

/** Scripts written without spaces: there a banned word has no edges to look for. */
const NO_SPACES = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Khmer}\p{Script=Lao}\p{Script=Myanmar}]/u;

export function hasWord(text: string, word: string): boolean {
  const w = word.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (!w) return false;
  return new RegExp(NO_SPACES.test(w) ? w : `(?<![\\p{L}\\p{N}_])${w}(?![\\p{L}\\p{N}_])`, "iu").test(text);
}

/** Deterministic checks: length, banned words (whole-word, any alphabet) and the advertising rules of the workspace's industry. */
export function deterministicCheck(i: CriticInput): string[] {
  const issues: string[] = [];
  const max = limitFor(i.platform);
  const length = postLength(i.platform, i.text);
  if (length > max) issues.push(`over ${i.platform} limit (${length}/${max})`);
  if (!i.text.trim()) issues.push("empty post");
  for (const w of i.bannedWords) if (hasWord(i.text, w)) issues.push(`banned word: ${w}`);
  for (const f of checkRules(i.text, i.who)) issues.push(`${f.term}: ${f.reason} ${f.suggestion}`);
  return issues;
}

const ReviewSchema = z.object({ passed: z.boolean(), issues: z.array(z.string()).default([]) });

/** Deterministic rules first; LLM tone/factuality review only if those pass. Fails closed on LLM error. */
export async function critique(i: CriticInput): Promise<CriticResult & { usage?: import("../llm").LlmUsage }> {
  const issues = deterministicCheck(i);
  if (issues.length) return { passed: false, issues };
  try {
    const { value, usage } = await completeJson({
      system: `You are a brand compliance critic. Flag off-tone copy and unverifiable or invented factual claims (statistics, awards, guarantees). The post may be in any language; write issues in English. ${packFor(i.who.industry).review(i.who).ask} ${packFor(i.who.industry).context(i.who).join(" ")}`,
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
