import { z } from "zod";
import { completeJson } from "../llm";
import { checkRules } from "../compliance";
import { packFor } from "../industries";
import type { Subject } from "../industries/types";
import { knowsVoice, type Voice } from "../voice/profile";
import { limitFor, postLength } from "./platforms";

export interface CriticInput {
  platform: string;
  text: string;
  bannedWords: string[];
  /** The workspace: its country and industry decide which advertising rules apply. */
  who: Subject;
  tone?: string;
  /** What we know about how they write. Without it a draft gets no voice score, rather than a made-up one. */
  voice?: Pick<Voice, "tone" | "lessons" | "samples">;
}
export interface CriticResult {
  passed: boolean;
  issues: string[];
  /** 0 to 100: how closely it sounds like the business. null = we have nothing to compare with. */
  voice: number | null;
  voiceNote: string;
}

/** Below this a draft goes back for another try. It is a matter of taste, so it never blocks an approval. */
export const VOICE_OK = 65;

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

const ReviewSchema = z.object({ passed: z.boolean(), issues: z.array(z.string()).default([]), voice: z.number().min(0).max(100).nullable().default(null), voice_note: z.string().default("") });

/** Deterministic rules first; LLM tone/factuality review only if those pass. Fails closed on LLM error. */
export async function critique(i: CriticInput): Promise<CriticResult & { usage?: import("../llm").LlmUsage }> {
  const issues = deterministicCheck(i);
  if (issues.length) return { passed: false, issues, voice: null, voiceNote: "" };
  const compare = !!i.voice && knowsVoice(i.voice);
  try {
    const { value, usage } = await completeJson({
      system: `You are a brand compliance critic. Flag off-tone copy and unverifiable or invented factual claims (statistics, awards, guarantees). The post may be in any language; write issues in English. ${packFor(i.who.industry).review(i.who).ask} ${packFor(i.who.industry).context(i.who).join(" ")}`,
      instruction: `Review this ${i.platform} post against the tone "${i.tone ?? "on-brand, professional"}". ${compare ? 'Then score from 0 to 100 how closely the post sounds like this business, comparing it with "voice": 90 or more only if they could have written it themselves, below 65 if a customer would notice someone else wrote it. The score is separate from "passed": an off-voice post can still pass. "voice_note" is one short sentence in English on what would bring it closer. ' : ""}Return {"passed": boolean, "issues": string[]${compare ? ', "voice": number, "voice_note": string' : ""}}.`,
      data: { post: i.text, ...(compare ? { voice: i.voice } : {}) },
      schema: ReviewSchema,
      mock: () => ({ passed: true, issues: [], voice: 84, voice_note: "Sample score, demo mode." }),
      maxTokens: 400,
    });
    return { passed: value.passed, issues: value.issues, voice: compare && value.voice !== null ? Math.round(value.voice) : null, voiceNote: compare ? value.voice_note.slice(0, 300) : "", usage };
  } catch (e) {
    return { passed: false, issues: [`critic unavailable: ${(e as Error).message}`], voice: null, voiceNote: "" };
  }
}
