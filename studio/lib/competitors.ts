import * as ai from "./ai";
import { cleanIdea, nicheKeywords, rankPosts, type ScoredPost } from "./competitor-score";
import {
  fetchCompetitor,
  mockSource,
  SourceUnavailable,
  type SourceResult,
} from "./competitor-sources";
import type { QueryResultRow } from "pg";

import { guardLegacySpend, meterLegacy } from "./billing/legacy";
import { recordCost } from "./costs";
import { pool } from "./db";
import { tOne, tMany, tSql } from "./tenant";
import type { Idea } from "./mock";
import type { Client, ContentItem } from "./types";

const bindTenant = (clientId: string) => ({
  one: <T extends QueryResultRow = QueryResultRow>(t: string, p: unknown[] = []) => tOne<T>(clientId, t, p),
  many: <T extends QueryResultRow = QueryResultRow>(t: string, p: unknown[] = []) => tMany<T>(clientId, t, p),
  sql: <T extends QueryResultRow = QueryResultRow>(t: string, p: unknown[] = []) => tSql<T>(clientId, t, p),
});

export const PLATFORMS = ["instagram", "youtube", "tiktok", "facebook", "linkedin", "x"] as const;
export type CompetitorPlatform = (typeof PLATFORMS)[number];

export interface Competitor {
  id: string;
  client_id: string;
  name: string;
  platform: CompetitorPlatform;
  handle: string;
  followers: number;
  active: boolean;
  last_synced_at: string | null;
  last_error: string;
  created_at: string;
}

export interface CompetitorPostRow {
  id: string;
  competitor_id: string;
  client_id: string;
  external_id: string;
  url: string;
  format: string;
  caption: string;
  posted_at: string | null;
  likes: number;
  comments: number;
  shares: number;
  views: number;
}

export interface RankedEntry {
  rank: number;
  account: string;
  platform: string;
  format: string;
  url: string;
  caption: string;
  score: number;
  outlier: number;
  relevance: number;
  likes: number;
  comments: number;
  shares: number;
  views: number;
}

export interface CompetitorReport {
  id: string;
  report_date: string;
  ranking: RankedEntry[];
  analysis: ai.CompetitorAnalysis & { drafted_content_ids?: string[]; notes?: string[] };
  created_at: string;
}

const WINDOW_DAYS = 30;
const TOP_N = 15;

export async function listCompetitors(clientId: string): Promise<Competitor[]> {
  const { many } = bindTenant(clientId);
  return many<Competitor>(
    `SELECT * FROM competitors WHERE client_id = $1 ORDER BY created_at ASC`,
    [clientId],
  );
}

export function cleanHandle(raw: string): string {
  return raw
    .trim()
    .replace(/^https?:\/\/[^/]+\//i, "")
    .replace(/^@/, "")
    .replace(/[/?#].*$/, "")
    .toLowerCase();
}

export async function addCompetitor(
  client: Client,
  input: { name?: string; platform: string; handle: string },
): Promise<Competitor> {
  const { one } = bindTenant(client.id);
  const platform = input.platform.toLowerCase();
  if (!(PLATFORMS as readonly string[]).includes(platform)) {
    throw new Error(`platform must be one of: ${PLATFORMS.join(", ")}`);
  }
  const handle = cleanHandle(input.handle);
  if (!/^[a-z0-9._-]{2,60}$/.test(handle)) throw new Error("handle looks invalid");
  const row = await one<Competitor>(
    `INSERT INTO competitors (client_id, name, platform, handle)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (client_id, platform, handle) DO UPDATE SET active = true
     RETURNING *`,
    [client.id, (input.name || handle).trim().slice(0, 80), platform, handle],
  );
  return row!;
}

export async function removeCompetitor(client: Client, id: string): Promise<void> {
  const { sql } = bindTenant(client.id);
  await sql(`DELETE FROM competitors WHERE id = $1 AND client_id = $2`, [id, client.id]);
}

const production = () => process.env.NODE_ENV === "production";

async function fetchFor(c: Competitor): Promise<SourceResult> {
  const mock = process.env.MOCK_MODE === "true";
  if (mock) return mockSource(c.platform, c.handle);
  try {
    return await fetchCompetitor(c.platform, c.handle);
  } catch (err) {
    // Missing credentials: fake data is fine for local dev, never in production.
    if (err instanceof SourceUnavailable && !production()) return mockSource(c.platform, c.handle);
    throw err;
  }
}

export async function storePosts(
  c: Pick<Competitor, "id" | "client_id">,
  result: Pick<SourceResult, "followers" | "posts">,
): Promise<number> {
  const { sql } = bindTenant(c.client_id);
  let saved = 0;
  for (const p of result.posts) {
    if (!p.external_id) continue;
    await sql(
      `INSERT INTO competitor_posts
         (competitor_id, client_id, external_id, url, format, caption, posted_at, likes, comments, shares, views)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
       ON CONFLICT (competitor_id, external_id) DO UPDATE SET
         likes = EXCLUDED.likes, comments = EXCLUDED.comments, shares = EXCLUDED.shares,
         views = EXCLUDED.views, caption = EXCLUDED.caption, updated_at = now()`,
      [c.id, c.client_id, p.external_id, p.url, p.format, p.caption, p.posted_at,
       p.likes, p.comments, p.shares, p.views],
    );
    saved++;
  }
  await sql(
    `UPDATE competitors
        SET followers = CASE WHEN $2 > 0 THEN $2 ELSE followers END,
            last_synced_at = now(), last_error = ''
      WHERE id = $1`,
    [c.id, result.followers],
  );
  return saved;
}

/** Fetches every active competitor. One failing account never blocks the rest. */
export async function syncCompetitors(client: Client): Promise<{ synced: number; errors: string[]; costUsd: number }> {
  const { sql } = bindTenant(client.id);
  const list = (await listCompetitors(client.id)).filter((c) => c.active);
  const errors: string[] = [];
  let synced = 0;
  let costUsd = 0;
  for (const c of list) {
    try {
      const result = await fetchFor(c);
      await storePosts(c, result);
      costUsd += result.costUsd;
      synced++;
    } catch (err) {
      const msg = (err instanceof Error ? err.message : String(err)).slice(0, 300);
      errors.push(`${c.platform}/@${c.handle}: ${msg}`);
      await sql(`UPDATE competitors SET last_error = $2 WHERE id = $1`, [c.id, msg]);
    }
  }
  if (costUsd > 0) {
    await recordCost({ clientId: client.id, pipeline: "competitor_intel", provider: "apify", units: list.length, costUsd });
  }
  return { synced, errors, costUsd };
}

export async function rankedForClient(client: Client): Promise<ScoredPost<CompetitorPostRow & { account: string; platform: string }>[]> {
  const { many } = bindTenant(client.id);
  const rows = await many<CompetitorPostRow & { account: string; platform: string }>(
    `SELECT p.*, c.handle AS account, c.platform
       FROM competitor_posts p JOIN competitors c ON c.id = p.competitor_id
      WHERE p.client_id = $1 AND c.active
        AND coalesce(p.posted_at, p.first_seen_at) >= now() - ($2 || ' days')::interval`,
    [client.id, String(WINDOW_DAYS)],
  );
  return rankPosts(rows, nicheKeywords(client.brand_json || {}));
}

function toEntries(scored: Awaited<ReturnType<typeof rankedForClient>>): RankedEntry[] {
  return scored.slice(0, TOP_N).map((s, i) => ({
    rank: i + 1,
    account: s.post.account,
    platform: s.post.platform,
    format: s.post.format,
    url: s.post.url,
    caption: s.post.caption.slice(0, 500),
    score: s.score,
    outlier: Math.round(s.outlier * 10) / 10,
    relevance: Math.round(s.relevance * 100) / 100,
    likes: s.post.likes,
    comments: s.post.comments,
    shares: s.post.shares,
    views: s.post.views,
  }));
}

function mockAnalysis(client: Client, top: RankedEntry[], count: number): ai.CompetitorAnalysis {
  const city = (client.brand_json?.city as string) || "your city";
  const hooks = top.slice(0, count).map((t) => t.caption.split(/[.\n]/)[0] || "Top post");
  return {
    patterns: ["Specific, numbered hooks outperform generic advice", "Short videos beat static posts"],
    gaps: [`Few competitors tie their advice to real ${city} neighborhoods`],
    suggestions: top.slice(0, 3).map((t) => ({
      title: `Answer "${t.caption.split(/[.\n]/)[0]}" with local specifics`,
      why: `Scored ${t.outlier}x that account's normal engagement.`,
      beat_them_by: `Open with the number, add a ${city} example, end with one clear CTA.`,
    })),
    ideas: hooks.map((h, i): Idea => ({
      type: i % 2 ? "reel" : "post",
      pillar: ((client.brand_json?.pillars as string[]) || ["buyer education"])[0] || "buyer education",
      hook: `${h} — the ${city} version`.slice(0, 90),
      caption: `Everyone gives the generic answer. Here is what actually applies in ${city}, with one concrete example and what to do next.`,
      script: i % 2 ? `Hook: ${h}.\nBeat: the ${city}-specific detail.\nClose: one clear next step.` : "",
      media_prompt: `Editorial photo of ${city}, natural light, vertical 9:16, no text`,
      platforms: ["instagram", "facebook", "tiktok"],
    })),
  };
}

async function draftIdeas(client: Client, ideas: Idea[], inspiredBy: string[]): Promise<string[]> {
  const { one } = bindTenant(client.id);
  const ids: string[] = [];
  const fallbackPillar = ((client.brand_json?.pillars as string[]) || [])[0] || "education";
  for (const raw of ideas) {
    const idea = cleanIdea(raw, fallbackPillar);
    if (!idea) continue;
    const dup = await one(
      `SELECT 1 FROM content_items WHERE client_id = $1 AND lower(hook) = lower($2)
        AND created_at > now() - interval '30 days'`,
      [client.id, idea.hook],
    );
    if (dup) continue;
    const row = await one<ContentItem>(
      `INSERT INTO content_items
         (client_id, type, status, pillar, hook, caption, script, media_prompt, platform_targets, metrics_jsonb)
       VALUES ($1,$2,'idea',$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
      [client.id, idea.type, idea.pillar, idea.hook, idea.caption, idea.script, idea.media_prompt,
       idea.platforms, JSON.stringify({ source: "competitor_intel", inspired_by: inspiredBy.slice(0, 5) })],
    );
    if (row) ids.push(row.id);
  }
  return ids;
}

/**
 * The daily job: sync → rank → analyse → draft. Drafts land as `idea` and go
 * through the normal produce → compliance → human approval path; nothing is
 * ever published from here.
 */
export async function runDaily(
  client: Client,
  opts: { ideaCount?: number; force?: boolean } = {},
): Promise<CompetitorReport & { sync: { synced: number; errors: string[] } }> {
  await guardLegacySpend(client);
  const ideaCount = Math.min(Math.max(Number.isFinite(opts.ideaCount) ? opts.ideaCount! : 3, 0), 6);

  // One run per client at a time: a retried n8n call or a double click must not
  // double-fetch (paid APIs) or double-draft.
  // Session-level advisory locks belong to one connection, so hold a dedicated one.
  const lockKey = `competitors:${client.id}`;
  const conn = await pool.connect();
  try {
    const got = await conn.query<{ ok: boolean }>(`SELECT pg_try_advisory_lock(hashtext($1)) AS ok`, [lockKey]);
    if (!got.rows[0]?.ok) throw new Error("a competitor run is already in progress");
    try {
      return await runLocked(client, ideaCount, opts.force);
    } finally {
      await conn.query(`SELECT pg_advisory_unlock(hashtext($1))`, [lockKey]).catch(() => undefined);
    }
  } finally {
    conn.release();
  }
}

async function runLocked(
  client: Client,
  ideaCount: number,
  force?: boolean,
): Promise<CompetitorReport & { sync: { synced: number; errors: string[] } }> {
  const { one } = bindTenant(client.id);
  await housekeeping(client.id);
  const sync = await syncCompetitors(client);
  const scored = await rankedForClient(client);
  const ranking = toEntries(scored);
  const notes: string[] = [];
  if (!ranking.length) notes.push("No competitor posts yet — add competitors under Competitors.");

  let analysis: ai.CompetitorAnalysis = { patterns: [], gaps: [], suggestions: [], ideas: [] };
  if (ranking.length) {
    const input = ranking.slice(0, 10).map((r) => ({
      platform: r.platform, account: r.account, format: r.format,
      caption: r.caption, outlier: r.outlier, url: r.url,
    }));
    try {
      analysis = (await ai.analyzeCompetitors(client, input, ideaCount)) ?? mockAnalysis(client, ranking, ideaCount);
      await recordCost({ clientId: client.id, pipeline: "llm", provider: "openai", units: 1, costUsd: 0.04 });
    } catch (err) {
      console.error("analyzeCompetitors failed:", err);
      if (production()) {
        notes.push("AI analysis failed; ranking saved without suggestions.");
      } else {
        analysis = mockAnalysis(client, ranking, ideaCount);
      }
    }
  }

  const today = new Date().toISOString().slice(0, 10);
  const existing = await one<{ analysis: CompetitorReport["analysis"] }>(
    `SELECT analysis FROM competitor_reports WHERE client_id = $1 AND report_date = $2`,
    [client.id, today],
  );
  // Re-running the same day must not spam duplicate drafts.
  let drafted = existing?.analysis?.drafted_content_ids ?? [];
  if ((!drafted.length || force) && analysis.ideas.length) {
    drafted = await draftIdeas(client, analysis.ideas, ranking.slice(0, 5).map((r) => r.url));
  }

  const row = await one<CompetitorReport>(
    `INSERT INTO competitor_reports (client_id, report_date, ranking, analysis)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (client_id, report_date) DO UPDATE
       SET ranking = EXCLUDED.ranking, analysis = EXCLUDED.analysis, created_at = now()
     RETURNING *`,
    [client.id, today, JSON.stringify(ranking),
     JSON.stringify({ ...analysis, drafted_content_ids: drafted, notes: [...notes, ...sync.errors] })],
  );
  await meterLegacy(client.id, "competitor_daily", row!.id);
  return { ...row!, sync };
}

export async function latestReport(clientId: string): Promise<CompetitorReport | null> {
  const { one } = bindTenant(clientId);
  return one<CompetitorReport>(
    `SELECT * FROM competitor_reports WHERE client_id = $1 ORDER BY report_date DESC LIMIT 1`,
    [clientId],
  );
}

/** Keeps the table small and never lets fake data survive into a live install. */
async function housekeeping(clientId: string): Promise<void> {
  const { sql } = bindTenant(clientId);
  await sql(
    `DELETE FROM competitor_posts
      WHERE client_id = $1 AND coalesce(posted_at, first_seen_at) < now() - interval '90 days'`,
    [clientId],
  );
  await sql(`DELETE FROM competitor_reports WHERE client_id = $1 AND report_date < current_date - 180`, [clientId]);
  if (process.env.MOCK_MODE !== "true") {
    await sql(`DELETE FROM competitor_posts WHERE client_id = $1 AND external_id LIKE 'mock-%'`, [clientId]);
  }
}
