/**
 * Pure ranking logic for competitor content. No I/O, so it is unit-tested.
 *
 * A post's score answers: "did this beat what that account normally gets,
 * is it about OUR niche, and is it recent?" Raw likes are deliberately not
 * used — a 500k-follower account always out-likes a local agent.
 */

export interface ScorablePost {
  id: string;
  competitor_id: string;
  caption: string;
  posted_at: string | null;
  likes: number;
  comments: number;
  shares: number;
  views: number;
}

export interface ScoredPost<T extends ScorablePost = ScorablePost> {
  post: T;
  engagement: number;
  baseline: number;
  outlier: number; // engagement ÷ that account's median
  relevance: number; // 0–1 match to the client's niche keywords
  recency: number; // 0–1
  score: number; // 0–100, comparable across accounts and platforms
}

export function engagementOf(p: ScorablePost): number {
  const direct = p.likes + 2 * p.comments + 3 * p.shares;
  // Some platforms hide likes; fall back to a small share of views.
  return direct > 0 ? direct : Math.round(p.views * 0.02);
}

export function median(values: number[]): number {
  if (!values.length) return 0;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

export function relevanceOf(caption: string, keywords: string[]): number {
  const kws = keywords.map((k) => k.trim().toLowerCase()).filter(Boolean);
  if (!kws.length) return 1;
  const text = caption.toLowerCase();
  const hits = kws.filter((k) => text.includes(k)).length;
  return Math.min(hits / Math.min(3, kws.length), 1);
}

export function recencyOf(postedAt: string | null, now: Date): number {
  if (!postedAt) return 0.3;
  const ageDays = Math.max(0, (now.getTime() - new Date(postedAt).getTime()) / 86_400_000);
  return Math.exp(-ageDays / 14);
}

export function rankPosts<T extends ScorablePost>(
  posts: T[],
  keywords: string[],
  now = new Date(),
): ScoredPost<T>[] {
  const byAccount = new Map<string, number[]>();
  for (const p of posts) {
    const list = byAccount.get(p.competitor_id) ?? [];
    list.push(engagementOf(p));
    byAccount.set(p.competitor_id, list);
  }
  const baselines = new Map<string, number>();
  for (const [id, list] of byAccount) {
    // Fewer than 3 posts gives a meaningless median: treat as unranked-neutral.
    baselines.set(id, list.length >= 3 ? Math.max(median(list), 1) : 0);
  }

  const scored = posts.map((post): ScoredPost<T> => {
    const engagement = engagementOf(post);
    const baseline = baselines.get(post.competitor_id) ?? 0;
    const outlier = baseline > 0 ? Math.min(engagement / baseline, 10) : 1;
    const relevance = relevanceOf(post.caption, keywords);
    const recency = recencyOf(post.posted_at, now);
    // 10x outlier, fully relevant, posted today = 100.
    const score = (outlier / 10) * (0.4 + 0.6 * relevance) * (0.6 + 0.4 * recency) * 100;
    return { post, engagement, baseline, outlier, relevance, recency, score: Math.round(score * 10) / 10 };
  });

  return scored.sort((a, b) => b.score - a.score);
}

/** Niche keywords come from the client's own brand profile. */
export function nicheKeywords(brand: Record<string, unknown>): string[] {
  const out = new Set<string>();
  const add = (v: unknown) => {
    if (typeof v === "string") v.split(/[,;/]/).forEach((x) => x.trim() && out.add(x.trim().toLowerCase()));
    else if (Array.isArray(v)) v.forEach(add);
  };
  add(brand.niche_keywords);
  add(brand.niche);
  add(brand.pillars);
  add(brand.city);
  add(brand.neighborhoods);
  return [...out].filter((k) => k.length >= 3).slice(0, 25);
}

const IDEA_TYPES = new Set(["post", "reel", "video", "carousel", "story"]);
const IDEA_PLATFORMS = new Set(["instagram", "facebook", "tiktok", "youtube", "linkedin"]);

export interface CleanIdea {
  type: string;
  pillar: string;
  hook: string;
  caption: string;
  script: string;
  media_prompt: string;
  platforms: string[];
}

/** LLM output is untrusted: coerce to the DB's constraints or drop it. */
export function cleanIdea(raw: unknown, fallbackPillar: string): CleanIdea | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
  const hook = str(r.hook, 90);
  const caption = str(r.caption, 2200);
  if (!hook || !caption) return null;
  const type = str(r.type, 20).toLowerCase();
  const platforms = (Array.isArray(r.platforms) ? r.platforms : [])
    .map((p) => String(p).toLowerCase())
    .filter((p) => IDEA_PLATFORMS.has(p));
  return {
    type: IDEA_TYPES.has(type) ? type : "post",
    pillar: str(r.pillar, 80) || fallbackPillar,
    hook,
    caption,
    script: str(r.script, 3000),
    media_prompt: str(r.media_prompt, 1000),
    platforms: platforms.length ? platforms : ["instagram", "facebook"],
  };
}

/** Competitor text is attacker-controlled; strip control chars and cap length before it reaches an LLM. */
export function untrusted(text: string, max = 400): string {
  // eslint-disable-next-line no-control-regex
  return text.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
}
