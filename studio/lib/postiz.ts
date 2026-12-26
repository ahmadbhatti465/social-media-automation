import { RateLimitedError } from "./agents/retry";
import { platformFetch } from "./platforms/http";
import { PlatformError } from "./platforms/types";
import { assertConfigured, simulated } from "./providers";

/** Postiz public API (docs.postiz.com/public-api). One key serves the whole server, for every workspace. */
const base = () => (process.env.POSTIZ_API_URL || "").trim().replace(/\/$/, "");
const key = () => (process.env.POSTIZ_API_KEY || "").trim();
export const postizConfigured = (): boolean => Boolean(base() && key());
export const postizMock = (): boolean => simulated(postizConfigured());

/** Our platform names, and the Postiz channels that can post for each. */
const PROVIDERS: Record<string, readonly string[]> = {
  x: ["x"], linkedin: ["linkedin-page", "linkedin"], facebook: ["facebook"], instagram: ["instagram", "instagram-standalone"],
  threads: ["threads"], gbp: ["gmb"],
};
/** Campaigns call a Facebook page "meta"; accounts are saved under "facebook". */
export const accountPlatform = (platform: string): string => (platform.toLowerCase() === "meta" ? "facebook" : platform.toLowerCase());
export const platformOf = (provider: string): string | null => Object.keys(PROVIDERS).find((p) => PROVIDERS[p].includes(provider)) ?? null;

/** The settings Postiz requires for each kind of channel. Null: this kind needs choices we do not collect yet. Pure. */
export function settingsFor(provider: string): Record<string, unknown> | null {
  switch (provider) {
    case "x": return { __type: provider, who_can_reply_post: "everyone" };
    case "instagram": case "instagram-standalone": return { __type: provider, post_type: "post" };
    case "linkedin": case "linkedin-page": case "facebook": case "threads": return { __type: provider };
    case "gmb": return { __type: provider, topicType: "STANDARD" };
    default: return null;
  }
}

export interface PostizTarget { integrationId: string; provider: string; platform: string; content: string; mediaUrls: string[] }
/** ids: one post per target, in the order of the targets. */
export interface PostizResult { ids: string[]; mode: "mock" | "live" }
interface Media { id: string; path: string }

const SHARED = { clientId: "shared", platform: "postiz" }; // the limit is on the key, so every workspace shares one allowance
async function api<T>(path: string, body?: unknown): Promise<T> {
  assertConfigured(postizConfigured(), "Publishing through Postiz is");
  const res = await platformFetch(SHARED, `${base()}${path}`, {
    method: body ? "POST" : "GET",
    headers: { Authorization: key(), ...(body ? { "Content-Type": "application/json" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  }, { safeToRetry: true });
  return await res.json() as T;
}

async function upload(url: string): Promise<Media> {
  let m: Partial<Media>;
  try {
    m = await api<Partial<Media>>("/upload-from-url", { url });
  } catch (e) {
    // A picture uploaded twice harms nobody, so unlike a post this may always be tried again.
    if (e instanceof PlatformError && e.opts.outcomeUnknown) throw new PlatformError(`Postiz could not take the picture (${e.message})`, { retryable: true });
    throw e;
  }
  if (!m.id || !m.path) throw new PlatformError("Postiz did not accept the picture", { retryable: false });
  return { id: m.id, path: m.path };
}

export interface RemotePost { id: string; state: string; releaseURL: string; error: string; publishDate: string; integrationId: string }

/** Every post of every workspace in a period: one request covers them all. */
export async function listPosts(from: Date, to: Date): Promise<RemotePost[]> {
  const out: RemotePost[] = [];
  for (let page = 0; page < 5; page++) {
    const q = new URLSearchParams({ startDate: from.toISOString(), endDate: to.toISOString(), page: String(page) });
    const r = await api<{ posts?: Record<string, any>[]; hasMore?: boolean }>(`/posts?${q}`);
    for (const p of r.posts ?? []) out.push({ id: String(p.id ?? ""), state: String(p.state ?? ""), releaseURL: String(p.releaseURL ?? ""), error: String(p.error ?? ""), publishDate: String(p.publishDate ?? ""), integrationId: String(p.integration?.id ?? "") });
    if (!r.hasMore) break;
  }
  return out;
}

/** Posts now, or at `at` when that is more than a minute away. */
export async function createPost(targets: PostizTarget[], at: Date): Promise<PostizResult> {
  if (postizMock()) {
    const ids = targets.map(() => `mock-${Math.random().toString(36).slice(2, 10)}`);
    console.info(`[postiz:mock] ${targets.length} target(s) at ${at.toISOString()} -> ${ids.join(",")}`);
    return { ids, mode: "mock" };
  }
  assertConfigured(postizConfigured(), "Publishing through Postiz is");

  const media = new Map<string, Media>();
  const posts = [];
  for (const t of targets) {
    const settings = settingsFor(t.provider);
    if (!settings) throw new PlatformError(`Posting to ${t.provider || t.platform} through Postiz is not supported yet`, { retryable: false });
    if (t.provider.startsWith("instagram") && !t.mediaUrls.length) throw new PlatformError("Instagram posts need an image; this draft has none", { retryable: false });
    for (const u of t.mediaUrls) if (!media.has(u)) media.set(u, await upload(u));
    posts.push({ integration: { id: t.integrationId }, value: [{ content: t.content, image: t.mediaUrls.map((u) => media.get(u)!) }], settings });
  }

  const sentAt = Date.now();
  const later = at.getTime() - sentAt > 60_000;
  const body = { type: later ? "schedule" : "now", date: (later ? at : new Date(sentAt)).toISOString(), shortLink: false, tags: [], posts };
  let made: { postId?: string; integration?: string }[];
  try {
    const r = await api<typeof made | (typeof made)[number]>("/posts", body);
    made = Array.isArray(r) ? r : [r];
  } catch (e) {
    if (!(e instanceof PlatformError && e.opts.outcomeUnknown)) throw e;
    made = await findLanded(targets, new Date(body.date), e);
  }
  const ids = targets.map((t) => made.find((m) => m.integration === t.integrationId)?.postId ?? (targets.length === 1 ? made[0]?.postId : undefined) ?? "");
  // It may be live, so this is never tried again by itself.
  if (ids.some((id) => !id)) throw new PlatformError("Postiz took the post but gave no post number. Check Postiz before trying again", { retryable: false, outcomeUnknown: true });
  return { ids, mode: "live" };
}

/** Postiz stopped answering while we posted. Look whether the post is there; only a sure "no" may be tried again. */
async function findLanded(targets: PostizTarget[], date: Date, cause: PlatformError): Promise<{ postId: string; integration: string }[]> {
  let found: RemotePost[];
  try { found = await listPosts(new Date(date.getTime() - 2 * 60_000), new Date(date.getTime() + 2 * 60_000)); } catch { throw cause; }
  const mine = targets.map((t) => found.find((p) => p.integrationId === t.integrationId));
  if (mine.every((p) => !p)) throw new PlatformError(`Postiz did not take the post (${cause.message})`, { retryable: true });
  if (mine.some((p) => !p)) throw cause;
  return mine.map((p) => ({ postId: p!.id, integration: p!.integrationId }));
}

export interface PostizChannel { id: string; provider: string; platform: string | null; name: string; handle: string; problem: string }

/** The channels connected in Postiz. Also the test of the key: it throws a readable reason when that is wrong. */
export async function listChannels(): Promise<PostizChannel[]> {
  let rows: Record<string, any>[];
  try {
    rows = await api<Record<string, any>[]>("/integrations");
  } catch (e) {
    if (e instanceof RateLimitedError) throw new Error("Postiz allows no more requests this hour. Try again in a few minutes.");
    if (e instanceof PlatformError && (e.opts.status === 401 || e.opts.status === 403)) throw new Error("Postiz refused the API key. Check POSTIZ_API_KEY.");
    if (e instanceof PlatformError && e.opts.status === 404) throw new Error("Postiz was not found at that address. POSTIZ_API_URL must end in /public/v1.");
    throw e;
  }
  if (!Array.isArray(rows)) throw new Error("Postiz gave an unexpected answer. Check POSTIZ_API_URL.");
  return rows.map((i) => {
    const provider = String(i.identifier ?? "");
    return {
      id: String(i.id ?? ""), provider, platform: platformOf(provider), name: String(i.name ?? ""), handle: String(i.profile ?? ""),
      problem: i.disabled ? "Turned off in Postiz" : i.reconnectSuggested ? "Needs to be connected again in Postiz" : "",
    };
  });
}

export interface PostNumbers { impressions: number; reach: number; clicks: number; engagements: number }
const LABELS: [keyof PostNumbers, RegExp][] = [
  ["impressions", /^(post |media |total )?(impressions?|views?|plays?)$/i],
  ["reach", /^(post |total )?(reach|unique (views?|impressions?)|members reached)$/i],
  ["clicks", /^((link|url|post|total) )?clicks?$/i],
  ["engagements", /^(post |total )?(likes?|comments?|repl(y|ies)|shares?|reposts?|retweets?|quotes?|saves?|saved|bookmarks?|reactions?)$/i],
];
/** Turns Postiz's labelled series into our four numbers. The series are running totals unless they say "sum". Pure. */
export function readAnalytics(rows: { label?: string; data?: { total?: unknown }[]; total?: unknown; aggregation?: string }[]): PostNumbers {
  const out: PostNumbers = { impressions: 0, reach: 0, clicks: 0, engagements: 0 };
  const num = (v: unknown) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? Math.round(n) : 0; };
  for (const r of rows) {
    const to = LABELS.find(([, re]) => re.test((r.label ?? "").trim()))?.[0];
    if (!to) continue;
    const series = (r.data ?? []).map((d) => num(d.total));
    const n = r.total != null ? num(r.total) : r.aggregation === "sum" ? series.reduce((a, b) => a + b, 0) : series.at(-1) ?? 0;
    // Likes and comments add up; "views" and "impressions" are two names for the same people.
    out[to] = to === "engagements" ? out[to] + n : Math.max(out[to], n);
  }
  return out;
}

export async function postNumbers(postId: string, days = 30): Promise<PostNumbers | null> {
  const r = await api<unknown>(`/analytics/post/${encodeURIComponent(postId)}?date=${days}`);
  return Array.isArray(r) && r.length ? readAnalytics(r) : null; // nothing yet is not the same as zero
}
