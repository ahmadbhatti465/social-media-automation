import OpenAI from "openai";
import { recordCost } from "./costs";
import { withTenant } from "./tenant";

export type MemoryKind = "tone" | "product" | "top_post" | "visual_token" | "banned_word" | "sample" | "lesson";
export const MEMORY_KINDS: MemoryKind[] = ["tone", "lesson", "sample", "product", "banned_word", "top_post", "visual_token"];

const HASH_DIM = 256;
const HASH_MODEL = `hash-${HASH_DIM}-u`; // -u: reads every alphabet, so older vectors are made again
const OPENAI_MODEL = () => process.env.OPENAI_EMBED_MODEL || "text-embedding-3-small";
const MOCK = () => process.env.MOCK_MODE === "true";

/** Which embedding model is active right now. Vectors from different models are never compared. */
export function activeModel(): string {
  if (process.env.OPENAI_API_KEY && !MOCK()) return OPENAI_MODEL();
  return HASH_MODEL;
}

function fnv(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

const STOP = new Set("a an and are as at be but by for from has have how i if in is it its of on or our so that the their them then there these this to was we what when where which who why will with you your do does did can could should would not no yes".split(" "));

/** Deterministic lexical embedding (signed feature hashing over unigrams + bigrams). Offline fallback and test model. */
export function hashEmbed(text: string): number[] {
  const toks = (text.toLowerCase().match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]|[\p{L}\p{M}\p{N}']+/gu) ?? []).filter((t) => !STOP.has(t));
  const v = new Array<number>(HASH_DIM).fill(0);
  const add = (f: string, w: number) => { const h = fnv(f); v[h % HASH_DIM] += (h & 0x80000000 ? -1 : 1) * w; };
  toks.forEach((t, i) => { add(t, 1); if (i > 0) add(`${toks[i - 1]} ${t}`, 0.7); });
  const n = Math.sqrt(v.reduce((a, x) => a + x * x, 0)) || 1;
  return v.map((x) => x / n);
}

export function cosine(a: ArrayLike<number>, b: ArrayLike<number>): number {
  if (a.length !== b.length || !a.length) return 0;
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) { dot += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; }
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
}

let oa: OpenAI | undefined;

export async function embed(clientId: string | null, texts: string[]): Promise<{ vectors: number[][]; model: string }> {
  const model = activeModel();
  if (model === HASH_MODEL) {
    if (process.env.NODE_ENV === "production" && !MOCK()) throw new Error("OPENAI_API_KEY is required for brand-memory embeddings in production");
    return { vectors: texts.map(hashEmbed), model };
  }
  oa ??= new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
  const res = await oa.embeddings.create({ model, input: texts.map((t) => t.slice(0, 8000)) });
  const tokens = res.usage?.total_tokens ?? Math.ceil(texts.join(" ").length / 4);
  await recordCost({ clientId, pipeline: "llm", provider: "openai-embeddings", units: tokens, costUsd: (tokens * 0.02) / 1e6, tokensIn: tokens, meta: { model } });
  return { vectors: res.data.map((d) => d.embedding), model };
}

export async function addMemory(clientId: string, kind: MemoryKind, text: string, metadata: Record<string, unknown> = {}): Promise<{ id: string; embedded: boolean }> {
  const clean = text.trim().slice(0, 4000);
  if (!clean) throw new Error("memory text is empty");
  let vec: number[] | null = null;
  let model = "";
  if (kind !== "banned_word") {
    try { ({ vectors: [vec], model } = await embed(clientId, [clean])); } catch { /* stored without a vector; backfilled later */ }
  }
  const id = await withTenant(clientId, async (db) => (await db.query<{ id: string }>(
    `INSERT INTO brand_memory (client_id, kind, text, embedding, embedding_model, metadata) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
    [clientId, kind, clean, vec, model, JSON.stringify(metadata)])).rows[0].id);
  return { id, embedded: !!vec };
}

export const deleteMemory = (clientId: string, id: string) =>
  withTenant(clientId, (db) => db.query(`DELETE FROM brand_memory WHERE id=$1 AND client_id=$2`, [id, clientId]));

/** Corrects an entry. It then counts as the person's own words, so reading the website again leaves it alone. */
export async function updateMemory(clientId: string, id: string, text: string): Promise<void> {
  const clean = text.trim().slice(0, 4000);
  if (!clean) throw new Error("Write something, or delete the entry.");
  const r = await withTenant(clientId, (db) => db.query(
    `UPDATE brand_memory SET text=$3, embedding=NULL, metadata = metadata || '{"source":"you"}'::jsonb WHERE id=$1 AND client_id=$2 AND text <> $3`, [id, clientId, clean]));
  if (r.rowCount) await backfillEmbeddings(clientId, 5).catch(() => 0); // retrieve() tries again if this fails
}

export const listMemory = (clientId: string) =>
  withTenant(clientId, async (db) => (await db.query<{ id: string; kind: MemoryKind; text: string; embedded: boolean; source: string; created_at: Date }>(
    `SELECT id, kind, text, (embedding IS NOT NULL) AS embedded, coalesce(metadata->>'source','') AS source, created_at FROM brand_memory WHERE client_id=$1 ORDER BY created_at DESC LIMIT 200`, [clientId])).rows);

/** Embeds rows that have no vector, or a vector from a different model (e.g. after adding an OpenAI key). */
export async function backfillEmbeddings(clientId: string, limit = 100): Promise<number> {
  const model = activeModel();
  const rows = await withTenant(clientId, async (db) => (await db.query<{ id: string; text: string }>(
    `SELECT id, text FROM brand_memory WHERE client_id=$1 AND kind <> 'banned_word' AND (embedding IS NULL OR embedding_model <> $2) LIMIT $3`, [clientId, model, limit])).rows);
  if (!rows.length) return 0;
  const { vectors, model: used } = await embed(clientId, rows.map((r) => r.text));
  await withTenant(clientId, async (db) => {
    for (let i = 0; i < rows.length; i++) await db.query(`UPDATE brand_memory SET embedding=$2, embedding_model=$3 WHERE id=$1 AND client_id=$4`, [rows[i].id, vectors[i], used, clientId]);
  });
  return rows.length;
}

export interface Recalled { id: string; kind: MemoryKind; text: string; score: number }

/** Top-k most relevant memories for a query. Cosine is computed in-app over the tenant's (capped) rows. */
export async function retrieve(clientId: string, query: string, opts: { k?: number; kinds?: MemoryKind[] } = {}): Promise<{ items: Recalled[]; degraded: string }> {
  const { k = 8, kinds = ["tone", "product", "top_post", "visual_token", "sample"] } = opts;
  let degraded = "";
  let qv: number[] | null = null;
  let model = activeModel();
  try {
    await backfillEmbeddings(clientId, 50).catch(() => 0);
    ({ vectors: [qv], model } = await embed(clientId, [query]));
  } catch (e) { degraded = `embeddings unavailable (${(e as Error).message}); using most recent entries`; }

  const rows = await withTenant(clientId, async (db) => (await db.query<{ id: string; kind: MemoryKind; text: string; embedding: number[] | null; embedding_model: string }>(
    `SELECT id, kind, text, embedding, embedding_model FROM brand_memory WHERE client_id=$1 AND kind = ANY($2) ORDER BY created_at DESC LIMIT 1000`, [clientId, kinds])).rows);

  if (qv) {
    const scored = rows
      .filter((r) => r.embedding && r.embedding_model === model)
      .map((r) => ({ id: r.id, kind: r.kind, text: r.text, score: cosine(qv!, r.embedding!) }))
      .sort((a, b) => b.score - a.score);
    const picked = scored.slice(0, k);
    // Brand tone should never be crowded out by topical matches.
    const tone = rows.find((r) => r.kind === "tone");
    if (tone && !picked.some((p) => p.id === tone.id)) picked.push({ id: tone.id, kind: "tone", text: tone.text, score: 0 });
    if (picked.length) return { items: picked, degraded };
  }
  return { items: rows.slice(0, k).map((r) => ({ id: r.id, kind: r.kind, text: r.text, score: 0 })), degraded: degraded || (rows.length ? "no embedded memories yet; using most recent entries" : "") };
}
