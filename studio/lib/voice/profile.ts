import { tMany } from "../tenant";
import type { Client } from "../types";

export interface Voice { tone: string; banned: string[]; lessons: string[]; samples: string[] }

/** What every draft must follow, whatever its topic. Topical memories come from retrieve(). */
export async function voiceOf(clientId: string): Promise<Voice> {
  const rows = await tMany<{ kind: string; text: string }>(clientId,
    `SELECT kind, text FROM brand_memory WHERE client_id=$1 AND kind IN ('banned_word','tone','lesson','sample') ORDER BY created_at DESC LIMIT 400`, [clientId]);
  const of = (kind: string, n: number) => rows.filter((r) => r.kind === kind).slice(0, n).map((r) => r.text);
  return { tone: of("tone", 1)[0] ?? "", banned: of("banned_word", 200), lessons: of("lesson", 20), samples: of("sample", 6).map((s) => s.slice(0, 700)) };
}

/** Enough to judge whether a draft sounds like them. */
export const knowsVoice = (v: Pick<Voice, "tone" | "lessons" | "samples">): boolean => !!(v.tone || v.lessons.length || v.samples.length);

/** The same workspace with what we learned about its voice, for the prompts in lib/ai.ts. */
export async function withVoice(client: Client): Promise<Client> {
  const v = await voiceOf(client.id);
  const voice = [
    client.brand_json?.voice || v.tone,
    ...(client.brand_json?.voice && v.tone ? [v.tone] : []),
    ...(v.lessons.length ? [`They corrected earlier drafts, so always follow: ${v.lessons.join(" | ")}`] : []),
    ...(v.samples.length ? [`Their own writing, to imitate in rhythm and wording but not to copy: ${v.samples.slice(0, 3).map((s) => JSON.stringify(s)).join(" ")}`] : []),
    ...(v.banned.length ? [`Never use these words: ${v.banned.join(", ")}`] : []),
  ].filter(Boolean).join("\n");
  return voice ? { ...client, brand_json: { ...client.brand_json, voice } } : client;
}
