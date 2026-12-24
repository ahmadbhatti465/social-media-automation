/**
 * Data sources for competitor posts.
 *
 * Only sources that are official or contractually provided are used:
 *   - YouTube      → YouTube Data API v3 (public data, API key)
 *   - Instagram    → Graph API `business_discovery` (public Business/Creator
 *                    accounts, using the client's own connected IG account)
 *   - TikTok & co  → an Apify actor YOU configure and pay for (APIFY_TOKEN +
 *                    APIFY_ACTOR_<PLATFORM>). The actor's output shape varies,
 *                    so the mapping below is tolerant, but verify it against
 *                    your actor before relying on it.
 *   - anything else → POST /api/v1/competitors/import (manual / CSV export)
 *
 * We do NOT scrape logged-in pages directly: it violates platform terms and
 * gets the connected accounts banned.
 */

export interface NormalizedPost {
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

export interface SourceResult {
  followers: number;
  posts: NormalizedPost[];
  /** Estimated provider cost in USD for this fetch. */
  costUsd: number;
}

export class SourceUnavailable extends Error {}

const TIMEOUT_MS = 25_000;

async function getJson(url: string, init?: RequestInit): Promise<unknown> {
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!res.ok) {
    // Never echo the URL back: it can contain access tokens.
    const body = (await res.text()).slice(0, 200);
    throw new Error(`HTTP ${res.status} from source: ${body}`);
  }
  return res.json();
}

const n = (v: unknown): number => {
  const x = Number(v);
  return Number.isFinite(x) && x > 0 ? Math.round(x) : 0;
};
const s = (v: unknown): string => (typeof v === "string" ? v : "");
const iso = (v: unknown): string | null => {
  if (v == null || v === "") return null;
  const d = typeof v === "number" ? new Date(v < 1e12 ? v * 1000 : v) : new Date(String(v));
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
};
type Obj = Record<string, unknown>;
const o = (v: unknown): Obj => (v && typeof v === "object" ? (v as Obj) : {});

// ── YouTube ─────────────────────────────────────────────────────────────────
export async function fetchYouTube(handle: string): Promise<SourceResult> {
  const key = process.env.YOUTUBE_API_KEY;
  if (!key) throw new SourceUnavailable("YOUTUBE_API_KEY is not set");
  const h = handle.replace(/^@/, "");
  const base = "https://www.googleapis.com/youtube/v3";

  const ch = o(await getJson(
    `${base}/channels?part=statistics,contentDetails&forHandle=${encodeURIComponent("@" + h)}&key=${key}`,
  ));
  const channel = o((ch.items as unknown[] | undefined)?.[0]);
  const uploads = s(o(o(channel.contentDetails).relatedPlaylists).uploads);
  if (!uploads) throw new Error(`YouTube channel @${h} not found`);
  const followers = n(o(channel.statistics).subscriberCount);

  const pl = o(await getJson(
    `${base}/playlistItems?part=contentDetails&maxResults=25&playlistId=${uploads}&key=${key}`,
  ));
  const ids = ((pl.items as unknown[]) || []).map((i) => s(o(o(i).contentDetails).videoId)).filter(Boolean);
  if (!ids.length) return { followers, posts: [], costUsd: 0 };

  const vids = o(await getJson(
    `${base}/videos?part=snippet,statistics&id=${ids.join(",")}&key=${key}`,
  ));
  const posts = ((vids.items as unknown[]) || []).map((raw): NormalizedPost => {
    const v = o(raw);
    const sn = o(v.snippet);
    const st = o(v.statistics);
    return {
      external_id: s(v.id),
      url: `https://www.youtube.com/watch?v=${s(v.id)}`,
      format: "video",
      caption: `${s(sn.title)}\n${s(sn.description)}`.trim().slice(0, 2000),
      posted_at: iso(sn.publishedAt),
      likes: n(st.likeCount),
      comments: n(st.commentCount),
      shares: 0,
      views: n(st.viewCount),
    };
  });
  return { followers, posts, costUsd: 0 };
}

// ── Instagram (Graph API business_discovery) ────────────────────────────────
export async function fetchInstagram(handle: string): Promise<SourceResult> {
  const token = process.env.IG_ACCESS_TOKEN;
  const igUser = process.env.IG_USER_ID;
  if (!token || !igUser) throw new SourceUnavailable("IG_ACCESS_TOKEN / IG_USER_ID are not set");
  const h = handle.replace(/^@/, "");
  const fields =
    `business_discovery.username(${h}){followers_count,` +
    `media.limit(25){id,caption,like_count,comments_count,media_type,permalink,timestamp}}`;
  const ver = process.env.IG_GRAPH_VERSION || "v21.0";
  const data = o(await getJson(
    `https://graph.facebook.com/${ver}/${igUser}?fields=${encodeURIComponent(fields)}&access_token=${encodeURIComponent(token)}`,
  ));
  const bd = o(data.business_discovery);
  const media = ((o(bd.media).data as unknown[]) || []);
  const posts = media.map((raw): NormalizedPost => {
    const m = o(raw);
    const type = s(m.media_type);
    return {
      external_id: s(m.id),
      url: s(m.permalink),
      format: type === "VIDEO" ? "reel" : type === "CAROUSEL_ALBUM" ? "carousel" : "post",
      caption: s(m.caption).slice(0, 2000),
      posted_at: iso(m.timestamp),
      likes: n(m.like_count),
      comments: n(m.comments_count),
      shares: 0,
      views: 0,
    };
  });
  return { followers: n(bd.followers_count), posts, costUsd: 0 };
}

// ── Apify (TikTok and other platforms, bring-your-own actor) ────────────────
export async function fetchApify(platform: string, handle: string): Promise<SourceResult> {
  const token = process.env.APIFY_TOKEN;
  const actor = process.env[`APIFY_ACTOR_${platform.toUpperCase()}`];
  if (!token || !actor) {
    throw new SourceUnavailable(`APIFY_TOKEN / APIFY_ACTOR_${platform.toUpperCase()} are not set`);
  }
  const h = handle.replace(/^@/, "");
  const input =
    platform === "tiktok"
      ? { profiles: [h], resultsPerPage: 25 }
      : { usernames: [h], profiles: [h], resultsLimit: 25 };

  const items = await getJson(
    `https://api.apify.com/v2/acts/${encodeURIComponent(actor)}/run-sync-get-dataset-items?timeout=90`,
    {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify(input),
    },
  );
  const rows = Array.isArray(items) ? (items as unknown[]) : [];
  let followers = 0;
  const posts = rows.map((raw, i): NormalizedPost => {
    const r = o(raw);
    const author = o(r.authorMeta);
    followers = Math.max(followers, n(author.fans), n(r.followersCount), n(r.followers));
    return {
      external_id: s(r.id) || s(r.postId) || s(r.url) || `row-${i}`,
      url: s(r.webVideoUrl) || s(r.url),
      format: platform === "tiktok" ? "video" : "post",
      caption: (s(r.text) || s(r.caption) || s(r.description)).slice(0, 2000),
      posted_at: iso(r.createTimeISO ?? r.createTime ?? r.timestamp ?? r.date),
      likes: n(r.diggCount ?? r.likesCount ?? r.likes),
      comments: n(r.commentCount ?? r.commentsCount ?? r.comments),
      shares: n(r.shareCount ?? r.sharesCount ?? r.shares),
      views: n(r.playCount ?? r.viewsCount ?? r.views),
    };
  });
  const perRun = Number(process.env.APIFY_COST_PER_RUN_USD || 0.05);
  return { followers, posts, costUsd: Number.isFinite(perRun) ? perRun : 0.05 };
}

export async function fetchCompetitor(platform: string, handle: string): Promise<SourceResult> {
  switch (platform) {
    case "youtube":
      return fetchYouTube(handle);
    case "instagram":
      return fetchInstagram(handle);
    default:
      return fetchApify(platform, handle);
  }
}

/** Deterministic fake data so the whole flow runs locally with MOCK_MODE. */
export function mockSource(platform: string, handle: string, now = new Date()): SourceResult {
  let seed = 0;
  for (const ch of handle) seed = (seed * 31 + ch.charCodeAt(0)) >>> 0;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
  const topics = [
    "First-time buyer mistakes that cost thousands",
    "What your home inspection really means",
    "Neighborhood tour: where the best coffee is",
    "Mortgage rates explained in 30 seconds",
    "Staging tips that sold this house in 4 days",
    "Closing costs nobody warns you about",
    "Home buying checklist for your first offer",
    "Day in the life of a local real estate agent",
  ];
  const followers = 5000 + Math.floor(rnd() * 40000);
  const posts = topics.map((t, i): NormalizedPost => {
    const base = followers * (0.01 + rnd() * 0.02);
    const spike = i === 1 || i === 5 ? 6 + rnd() * 4 : 1;
    const likes = Math.round(base * spike);
    return {
      external_id: `mock-${handle}-${i}`,
      url: `https://example.invalid/${platform}/${handle}/${i}`,
      format: i % 2 ? "reel" : "post",
      caption: `${t}. Save this for later.`,
      posted_at: new Date(now.getTime() - (i * 2 + 1) * 86_400_000).toISOString(),
      likes,
      comments: Math.round(likes * 0.05),
      shares: Math.round(likes * 0.03),
      views: likes * 20,
    };
  });
  return { followers, posts, costUsd: 0 };
}
