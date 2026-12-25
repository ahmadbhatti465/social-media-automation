import { z } from "zod";

import { canRun } from "../billing/entitlements";
import { recordLlm } from "../billing/events";
import { completeJson } from "../llm";
import { addMemory } from "../memory";
import { tMany, tSql } from "../tenant";

const MAX_LESSONS = 40;
const words = (s: string) => s.replace(/https?:\/\/\S+/g, " ").toLowerCase().match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]|[\p{L}\p{M}\p{N}']+/gu) ?? [];

/** A typo or a moved comma teaches nothing. Pure. */
export function worthLearning(before: string, after: string): boolean {
  if (!before.trim() || !after.trim()) return false;
  const a = new Map<string, number>();
  for (const w of words(before)) a.set(w, (a.get(w) ?? 0) + 1);
  let changed = 0;
  for (const w of words(after)) { const n = a.get(w) ?? 0; if (n) a.set(w, n - 1); else changed += 1; }
  for (const n of a.values()) changed += n;
  const marks = (s: string) => (s.match(/[!\p{Extended_Pictographic}]/gu) ?? []).length;
  return changed >= 3 || Math.abs(marks(before) - marks(after)) >= 2;
}

const Lesson = z.object({ lesson: z.string().max(300).nullable(), replaces: z.number().int().nullable().default(null) });

async function save(clientId: string, text: string, meta: Record<string, unknown>): Promise<void> {
  await addMemory(clientId, "lesson", text, meta);
  // The oldest make room, so the list stays short enough to follow.
  await tSql(clientId, `DELETE FROM brand_memory WHERE client_id=$1 AND kind='lesson' AND id NOT IN (SELECT id FROM brand_memory WHERE client_id=$1 AND kind='lesson' ORDER BY created_at DESC LIMIT ${MAX_LESSONS})`, [clientId]);
}

/** Works out the preference behind an edit. Returns the lesson it saved, or null when there was none. */
export async function learnFromEdit(clientId: string, before: string, after: string, ref: string): Promise<string | null> {
  if (!worthLearning(before, after) || !(await canRun(clientId)).canRun) return null;
  const known = await tMany<{ id: string; text: string }>(clientId, `SELECT id, text FROM brand_memory WHERE client_id=$1 AND kind='lesson' ORDER BY created_at DESC LIMIT ${MAX_LESSONS}`, [clientId]);
  const { value, usage } = await completeJson({
    system: "You study how a business owner corrects drafts that were written for them, and find the preference behind each correction. The drafts may be in any language; write in English.",
    instruction: `Compare "before" with "after". If the change shows a preference that would also apply to other posts (tone, length, wording, structure, what to mention or avoid), return it as one short instruction that starts with a verb. Return null for a corrected fact, date, price or typo, for anything that only fits this one post, and for a preference that "known" already covers. If it corrects or sharpens a known one, give that one's number in "replaces". Return {"lesson": string|null, "replaces": number|null}.`,
    data: { before: before.slice(0, 3000), after: after.slice(0, 3000), known: known.map((k, n) => ({ n, text: k.text })) },
    schema: Lesson, maxTokens: 300,
    mock: () => ({ lesson: words(after).length < words(before).length ? "Keep posts shorter than the first draft." : "Add a concrete detail, the way they do in their edits.", replaces: null }),
  });
  await recordLlm(clientId, usage, "lesson");
  const lesson = value.lesson?.trim();
  if (!lesson || known.some((k) => k.text.toLowerCase() === lesson.toLowerCase())) return null;
  const old = value.replaces === null ? undefined : known[value.replaces];
  await save(clientId, lesson, { source: "edit", ref, before: before.slice(0, 300), after: after.slice(0, 300) });
  if (old) await tSql(clientId, `DELETE FROM brand_memory WHERE id=$2 AND client_id=$1`, [clientId, old.id]);
  return lesson;
}

/** A reason someone typed when they rejected a draft is already the lesson. */
export async function learnFromReason(clientId: string, reason: string, ref: string): Promise<boolean> {
  const text = reason.trim().slice(0, 400);
  if (text.length < 4) return false;
  const same = await tMany(clientId, `SELECT 1 FROM brand_memory WHERE client_id=$1 AND kind='lesson' AND lower(text)=lower($2)`, [clientId, text]);
  if (same.length) return false;
  await save(clientId, text, { source: "rejection", ref });
  return true;
}
