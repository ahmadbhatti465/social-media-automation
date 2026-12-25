import { z } from "zod";

import { completeJson, LLM_MOCK, searchJson, type Found, type LlmUsage } from "../llm";
import { countryName, languageName } from "../locale";
import type { Client } from "../types";

export interface Topic { title: string; why: string; sources: Found[] }
/** `web`: found by searching just now, each topic with its pages. `model_knowledge`: search was not available. */
export interface Research { source: "web" | "model_knowledge"; note: string; topics: Topic[]; searched_at: string }

const Plain = z.object({ topics: z.array(z.object({ title: z.string(), why: z.string() })).min(1) });
const Searched = z.object({ topics: z.array(z.object({ title: z.string(), why: z.string(), urls: z.array(z.string()).default([]) })).min(1).max(8) });

/** Keeps only addresses the search really returned, and drops topics left with none. Pure. */
export function withSources(topics: z.infer<typeof Searched>["topics"], found: Found[]): Topic[] {
  const byUrl = new Map(found.map((f) => [f.url, f]));
  return topics.map((t) => ({ title: t.title, why: t.why, sources: [...new Set(t.urls)].flatMap((u) => byUrl.get(u) ?? []).slice(0, 3) })).filter((t) => t.sources.length);
}

export async function researchTopics(client: Pick<Client, "country" | "timezone" | "content_language">, i: { topic: string; platforms: string[] }): Promise<{ output: Research; usage: LlmUsage }> {
  const searched_at = new Date().toISOString();
  const spent: LlmUsage = { tokensIn: 0, tokensOut: 0, costUsd: 0 };
  let note = "";
  if (!LLM_MOCK && process.env.WEB_RESEARCH !== "false") {
    try {
      const { value, found, usage } = await searchJson({
        system: `You are a social media researcher for a small business in ${countryName(client.country)}. Search for what people there are talking about, asking or planning now that this business could honestly post about: news, seasons, local dates, questions. Search in ${languageName(client.content_language)} when that finds more. Skip politics, tragedies and rumours. Never invent a statistic.`,
        instruction: `Find up to 5 timely angles for the topic. Today is ${searched_at.slice(0, 10)}. Return {"topics":[{"title":string,"why":string,"urls":string[]}]} with title and why in English. "why" is one sentence that says what you found and when. "urls" are the exact addresses of the pages it rests on.`,
        data: i, schema: Searched, place: client,
      });
      const topics = withSources(value.topics, found);
      if (topics.length) return { output: { source: "web", note: "", topics, searched_at }, usage };
      add(spent, usage);
      note = "The search found nothing recent enough to use.";
    } catch (e) {
      add(spent, (e as { usage?: LlmUsage }).usage);
      note = "Live search was not available.";
      console.warn("[research] falling back to model knowledge:", (e as Error).message.slice(0, 300));
    }
  }
  const { value, usage } = await completeJson({
    system: "You are a social media trend researcher. Be specific and avoid invented statistics. You cannot see the news: suggest angles that hold at any time, and never claim that something is happening now.",
    instruction: `List 5 content angles for the topic and platforms. Return {"topics":[{"title":string,"why":string}]}.`,
    data: i, schema: Plain,
    mock: () => ({
      topics: [
        { title: `${i.topic}: myth vs reality`, why: "Myth-busting formats drive saves and shares" },
        { title: `Behind the scenes of ${i.topic}`, why: "Authenticity performs on LinkedIn and Instagram" },
        { title: `3 quick wins for ${i.topic}`, why: "Listicles are easy to skim" },
      ],
    }),
  });
  add(spent, usage);
  return { output: { source: "model_knowledge", note, topics: value.topics.map((t) => ({ ...t, sources: [] })), searched_at }, usage: spent };
}

function add(to: LlmUsage, more?: LlmUsage): void {
  if (!more) return;
  to.tokensIn += more.tokensIn; to.tokensOut += more.tokensOut; to.costUsd += more.costUsd;
}
