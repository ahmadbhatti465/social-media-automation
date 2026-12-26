import { z } from "zod";

import { audit } from "../audit";
import { recordLlm } from "../billing/events";
import { guardLegacySpend } from "../billing/legacy";
import { completeJson } from "../llm";
import { addMemory, type MemoryKind } from "../memory";
import { rateLimit } from "../rate-limit";
import { tMany, tSql } from "../tenant";
import type { Client } from "../types";
import { readSite } from "./site";

const Learned = z.object({
  tone: z.string().default(""),
  products: z.array(z.string()).default([]),
  avoid: z.array(z.string()).default([]),
  quotes: z.array(z.string()).default([]),
});

const flat = (s: string) => s.replace(/\s+/g, " ").trim();
const list = (items: string[], n: number, max: number) => [...new Set(items.map(flat).filter((s) => s.length > 2))].slice(0, n).map((s) => s.slice(0, max));

/** Sentences for the mock and nothing else: the first few lines that read like prose. */
const prose = (lines: string[]) => lines.filter((l) => l.length > 40);

export interface LearnResult { pages: number; learned: number }

/**
 * Reads the customer's website and pasted posts, and writes what it learned to brand memory,
 * where they can correct each line. Reading again replaces what the website taught last time,
 * but never an entry a person wrote or corrected.
 */
export async function learnVoice(client: Client, userId: string | null, i: { website: string; samples: string[] }): Promise<LearnResult> {
  const samples = i.samples.map((s) => s.trim()).filter((s) => s.length >= 20).slice(0, 5).map((s) => s.slice(0, 3000));
  if (!i.website.trim() && !samples.length) throw new Error("Add your website, or paste at least one post of 20 characters or more.");
  await guardLegacySpend(client);
  if (!(await rateLimit(`voice:${client.id}`, 10, 864e5)).ok) throw new Error("You have done this 10 times today. Try again tomorrow, or edit the entries by hand.");

  const site = i.website.trim() ? await readSite(i.website) : null;
  const all = flat([site?.text ?? "", ...samples].join("\n"));
  const { value, usage } = await completeJson({
    system: "You study how a business writes and what it sells, so that a colleague can write social posts that sound like it. Use only what the text shows. Never add a fact, price, award or claim that is not there.",
    instruction: `Read the website text and posts. Return {"tone": string, "products": string[], "avoid": string[], "quotes": string[]}.
"tone": 2 to 4 sentences in English on how they write: sentence length, how formal, humour, how they address the reader, emoji, typical words. Specific enough to imitate; not "friendly and professional".
"products": up to 8 facts in English on what they sell, to whom, where, and anything they always mention.
"avoid": up to 5 words or phrases, in their language, that would clearly not sound like them. Empty if unsure.
"quotes": up to 4 passages of 1 to 3 sentences copied exactly, in the original language, that show the voice best. Not menus, addresses or legal text.`,
    data: { website: site?.text ?? "", posts: samples },
    schema: Learned, maxTokens: 2000,
    mock: () => ({
      tone: "Short, plain sentences. Speaks to the reader directly and names real things instead of praising them.",
      products: (site?.lines ?? []).filter((l) => l.length > 12 && l.length < 90).slice(0, 3),
      avoid: [], quotes: prose(site?.lines ?? []).slice(0, 2),
    }),
  });
  await recordLlm(client.id, usage, "voice");

  const entries: { kind: MemoryKind; text: string; source: string }[] = [
    // A quote the model improved is not their voice, so only exact ones count.
    ...list(value.quotes, 4, 700).filter((q) => all.includes(q)).map((text) => ({ kind: "sample" as const, text, source: "website" })),
    ...samples.map((text) => ({ kind: "sample" as const, text, source: "pasted" })),
    ...list(value.products, 8, 400).map((text) => ({ kind: "product" as const, text, source: "website" })),
    // Part of the tone, not of the banned words: those block a post, and only a person should decide that.
    ...list([[value.tone, value.avoid.length ? `Would not say: ${list(value.avoid, 5, 60).join(", ")}.` : ""].filter(Boolean).join(" ")], 1, 1200).map((text) => ({ kind: "tone" as const, text, source: site ? "website" : "posts" })),
  ];
  await tSql(client.id, `DELETE FROM brand_memory WHERE client_id=$1 AND metadata->>'source' IN ('website','posts')`, [client.id]);
  const have = new Set((await tMany<{ k: string }>(client.id, `SELECT kind || ':' || text AS k FROM brand_memory WHERE client_id=$1`, [client.id])).map((r) => r.k));
  let learned = 0;
  for (const e of entries) {
    if (have.has(`${e.kind}:${e.text}`)) continue;
    await addMemory(client.id, e.kind, e.text, { source: e.source });
    learned += 1;
  }
  if (site) await tSql(client.id, `UPDATE clients SET brand_json = brand_json || jsonb_build_object('website', $2::text) WHERE id=$1`, [client.id, site.url]);
  await audit({ clientId: client.id, actor: userId ? { type: "user", id: userId } : { type: "system" }, action: "voice.learn", meta: { pages: site?.pages ?? [], posts: samples.length, learned } });
  return { pages: site?.pages.length ?? 0, learned };
}
