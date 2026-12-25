import { z } from "zod";
import { packFor } from "../industries";
import type { Subject } from "../industries/types";
import { completeJson } from "../llm";
import { writeIn } from "../locale";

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
    mock: () => ({
      summary: `Awareness-to-action sequence for: ${g.objective}`,
      posts: g.platforms.flatMap((platform, pi) =>
        [0, 1].map((n) => ({
          platform, hook: n === 0 ? `Why ${g.objective.slice(0, 40)} matters now` : `A simple way to start: ${g.objective.slice(0, 30)}`,
          angle: n === 0 ? "problem-aware story" : "practical how-to",
          format: n === 0 ? "text" : "list", dayOffset: Math.min(g.days, n * 2 + pi), hour: 9 + pi, rationale: n === 0 ? "Open with a relatable problem to earn attention" : "Follow with actionable value to drive clicks",
        })),
      ),
    }),
  });
}
