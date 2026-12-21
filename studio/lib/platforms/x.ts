import { form, platformFetch } from "./http";
import { fetchOwnImage } from "./media";
import { PlatformError, type Connection, type PlatformAdapter } from "./types";

const SCOPES = () => process.env.X_SCOPES || "tweet.read tweet.write users.read offline.access media.write";
const API = "https://api.x.com/2";

const basic = () =>
  process.env.X_CLIENT_SECRET
    ? { Authorization: `Basic ${Buffer.from(`${process.env.X_CLIENT_ID}:${process.env.X_CLIENT_SECRET}`).toString("base64")}` }
    : ({} as Record<string, string>);

async function tokenCall(body: Record<string, string>) {
  const res = await fetch(`${API}/oauth2/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", ...basic() },
    body: form({ ...body, client_id: process.env.X_CLIENT_ID! }),
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new PlatformError(`x token ${res.status}: ${(await res.text()).slice(0, 200)}`, { status: res.status });
  return (await res.json()) as { access_token: string; refresh_token?: string; expires_in?: number; scope?: string };
}

const auth = (c: Connection, extra: Record<string, string> = {}) => ({ Authorization: `Bearer ${c.accessToken}`, ...extra });

export const x: PlatformAdapter = {
  platform: "x",
  label: "X",
  configured: () => !!process.env.X_CLIENT_ID,

  authUrl: ({ state, redirectUri, codeChallenge }) =>
    `https://x.com/i/oauth2/authorize?${form({ response_type: "code", client_id: process.env.X_CLIENT_ID!, redirect_uri: redirectUri, scope: SCOPES(), state, code_challenge: codeChallenge, code_challenge_method: "S256" })}`,

  async exchange({ code, redirectUri, codeVerifier }) {
    const t = await tokenCall({ grant_type: "authorization_code", code, redirect_uri: redirectUri, code_verifier: codeVerifier });
    const me = await fetch(`${API}/users/me`, { headers: { Authorization: `Bearer ${t.access_token}` }, signal: AbortSignal.timeout(20_000) });
    if (!me.ok) throw new PlatformError(`x users/me ${me.status}`);
    const u = ((await me.json()) as { data: { id: string; username: string } }).data;
    return {
      accountRef: u.id,
      accessToken: t.access_token,
      refreshToken: t.refresh_token,
      expiresAt: t.expires_in ? new Date(Date.now() + t.expires_in * 1000) : null,
      scopes: (t.scope || SCOPES()).split(/[ ,]+/).filter(Boolean),
      meta: { username: u.username },
    };
  },

  async refresh(conn) {
    if (!conn.refreshToken) throw new PlatformError("X token expired and no refresh token is available — reconnect the account");
    const t = await tokenCall({ grant_type: "refresh_token", refresh_token: conn.refreshToken });
    // X rotates refresh tokens: the new one must replace the old.
    return { accessToken: t.access_token, refreshToken: t.refresh_token ?? conn.refreshToken, expiresAt: t.expires_in ? new Date(Date.now() + t.expires_in * 1000) : null };
  },

  async publish(conn, input) {
    const warnings: string[] = [];
    let mediaId = "";
    if (input.mediaUrl) {
      try {
        const img = await fetchOwnImage(input.mediaUrl);
        if (!img) warnings.push("image skipped (unsupported type or not hosted by this app)");
        else {
          const fd = new FormData();
          fd.set("media", new Blob([new Uint8Array(img.buffer)], { type: img.type }), "image");
          fd.set("media_category", "tweet_image");
          const r = await platformFetch(conn, `${API}/media/upload`, { method: "POST", headers: auth(conn), body: fd });
          const j = (await r.json()) as { data?: { id?: string }; media_id_string?: string };
          mediaId = j.data?.id ?? j.media_id_string ?? "";
        }
      } catch (e) {
        if ((e as Error).name === "RateLimitedError") throw e;
        warnings.push(`image skipped: ${(e as Error).message}`);
      }
    }
    const body: Record<string, unknown> = { text: input.text };
    if (mediaId) body.media = { media_ids: [mediaId] };
    const res = await platformFetch(conn, `${API}/tweets`, { method: "POST", headers: auth(conn, { "Content-Type": "application/json" }), body: JSON.stringify(body) });
    const id = ((await res.json()) as { data?: { id?: string } }).data?.id;
    if (!id) throw new PlatformError("X accepted the post but returned no id — check the platform before retrying", { outcomeUnknown: true });
    return { externalId: id, warnings };
  },

  async metrics(conn, externalId) {
    const get = (fields: string) => platformFetch(conn, `${API}/tweets/${externalId}?tweet.fields=${fields}`, { headers: auth(conn) }, { safeToRetry: true });
    let j: { data?: { public_metrics?: Record<string, number>; non_public_metrics?: Record<string, number> } };
    const partial: string[] = ["reach"];
    try {
      j = await (await get("public_metrics,non_public_metrics")).json();
    } catch (e) {
      if (!/ 40[13]:/.test((e as Error).message)) throw e;
      j = await (await get("public_metrics")).json(); // non-public metrics need owner context within 30 days
      partial.push("clicks");
    }
    const p = j.data?.public_metrics ?? {};
    const engagements = (p.like_count ?? 0) + (p.retweet_count ?? 0) + (p.reply_count ?? 0) + (p.quote_count ?? 0) + (p.bookmark_count ?? 0);
    return { impressions: p.impression_count ?? 0, reach: 0, clicks: j.data?.non_public_metrics?.url_link_clicks ?? 0, engagements, partial };
  },

  async listComments(conn, externalId) {
    const q = encodeURIComponent(`conversation_id:${externalId} -from:${conn.meta.username ?? ""}`);
    const res = await platformFetch(conn, `${API}/tweets/search/recent?query=${q}&tweet.fields=author_id,created_at&max_results=50`, { headers: auth(conn) }, { safeToRetry: true });
    const j = (await res.json()) as { data?: { id: string; text: string; author_id?: string; created_at?: string }[] };
    return (j.data ?? []).map((t) => ({ id: t.id, text: t.text, authorId: t.author_id, createdAt: t.created_at }));
  },

  async reply(conn, _externalId, commentId, text) {
    const res = await platformFetch(conn, `${API}/tweets`, {
      method: "POST", headers: auth(conn, { "Content-Type": "application/json" }),
      body: JSON.stringify({ text, reply: { in_reply_to_tweet_id: commentId } }),
    });
    return { id: ((await res.json()) as { data?: { id?: string } }).data?.id ?? "" };
  },
};
