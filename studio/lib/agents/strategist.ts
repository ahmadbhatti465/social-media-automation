import { z } from "zod";
import { packFor } from "../industries";
import type { Subject } from "../industries/types";
import { completeJson } from "../llm";
import { writeIn } from "../locale";
import type { MonthSlot } from "../goals/month";
import { sampleMonth, samplePlan } from "./samples";

export const BlueprintSchema = z.object({
  summary: z.string(),
  posts: z.array(z.object({
    platform: z.string(), hook: z.string(), angle: z.string(),
    format: z.string().default("text"), dayOffset: z.number().int().min(0).max(90), hour: z.number().int().min(0).max(23),
    rationale: z.string(),
  })).min(1).max(30),
});
export type Blueprint = z.infer<typeof BlueprintSchema>;

export interface GoalBrief {
  objective: string; audience: string; platforms: string[]; days: number; voice: unknown; research: unknown; brandContext: string[];
}

export async function planCampaign(g: GoalBrief, who: Subject & { content_language: string }) {
  return completeJson({
    system: `You are a social media strategist. Break a goal into a multi-post campaign blueprint with varied hooks, formats and a sensible posting cadence. Adapt each post to its platform. ${writeIn(who)} Only "hook" is read by customers; write summary, angle and rationale in English for our team. ${packFor(who.industry).context(who).join(" ")}`,
    instruction: `Plan at most 3 posts per platform spread across ${g.days} days. Return {"summary":string,"posts":[{"platform","hook","angle","format","dayOffset","hour","rationale"}]}. Use only these platforms: ${g.platforms.join(", ")}.`,
    data: g,
    schema: BlueprintSchema,
    maxTokens: 3000,
    mock: () => samplePlan(who.industry, g.platforms, g.days),
  });
}

const MonthSchema = z.object({
  summary: z.string(),
  posts: z.array(z.object({
    slot: z.number().int(), hook: z.string().min(1), angle: z.string(), format: z.string().default("text"),
    hour: z.number().int().min(0).max(23), rationale: z.string(),
  })).min(1).max(40),
});
export type MonthIdeas = z.infer<typeof MonthSchema>;

export interface MonthBrief {
  objective: string; audience: string; month: string; slots: (MonthSlot & { date: string })[];
  voice: unknown; research: unknown; brandContext: string[]; alreadyUsed: string[]; workedBest: unknown[];
}

/** Ideas for given days, channels and subjects. Which post goes where is decided in lib/goals/month.ts. */
export async function planMonth(g: MonthBrief, who: Subject & { content_language: string }) {
  return completeJson({
    system: `You are a social media strategist planning a month of posts for one business. Each post must stand alone and suit its channel. ${writeIn(who)} Only "hook" is read by customers; write summary, angle and rationale in English for our team. ${packFor(who.industry).context(who).join(" ")}`,
    instruction: `Give one idea for each of the ${g.slots.length} slots. Follow the slot's theme when it has one. Mix teaching, showing the work, answering questions and inviting people in; at most one in four may sell. Never repeat or rephrase anything in alreadyUsed, or another slot. Learn from workedBest without copying it. Mention a holiday or season only if it is real and close to the slot's date. Return {"summary":string,"posts":[{"slot":number,"hook","angle","format","hour":0-23 in local time,"rationale"}]}.`,
    data: g,
    schema: MonthSchema,
    maxTokens: 1000 + g.slots.length * 260,
    mock: () => sampleMonth(who.industry, g.slots),
  });
}
