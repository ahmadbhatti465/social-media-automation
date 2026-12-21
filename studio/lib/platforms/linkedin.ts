import { form, platformFetch } from "./http";
import { fetchOwnImage } from "./media";
import { PlatformError, type Connection, type PlatformAdapter } from "./types";

const VERSION = () => process.env.LINKEDIN_API_VERSION || "202411";
const SCOPES = () => process.env.LINKEDIN_SCOPES || "openid profile w_member_social";

/** LinkedIn "little text" reserves these characters; unescaped they truncate or mangle the post. `#` is left alone so hashtags work. */
export function escapeLinkedIn(text: string): string {
  return text.replace(/([\\|{}@\[\]()<>*_~])/g, "\\$1");
}

const rest = (c: Connection, extra: Record<string, string> = {}) => ({
  Authorization: `Bearer ${c.accessToken}`,
  "LinkedIn-Version": VERSION(),
  "X-Restli-Protocol-Version": "2.0.0",
  ...extra,
});

async function tokenCall(body: Record<string, string>) {
  const res = await fetch("https://www.linkedin.com/oauth/v2/accessToken", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: form({ ...body, client_id: process.env.LINKEDIN_CLIENT_ID!, client_secret: process.env.LINKEDIN_CLIENT_SECRET! }),
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new PlatformError(`linkedin token ${res.status}: ${(await res.text()).slice(0, 200)}`, { status: res.status });
  return (await res.json()) as { access_token: string; expires_in?: number; refresh_token?: string; scope?: string };
}

export const linkedin: PlatformAdapter = {
  platform: "linkedin",
  label: "LinkedIn",
  configured: () => !!(process.env.LINKEDIN_CLIENT_ID && process.env.LINKEDIN_CLIENT_SECRET),

  authUrl: ({ state, redirectUri }) =>
    `https://www.linkedin.com/oauth/v2/authorization?${form({ response_type: "code", client_id: process.env.LINKEDIN_CLIENT_ID!, redirect_uri: redirectUri, state, scope: SCOPES() })}`,

  async exchange({ code, redirectUri }) {
    const t = await tokenCall({ grant_type: "authorization_code", code, redirect_uri: redirectUri });
    const me = await fetch("https://api.linkedin.com/v2/userinfo", { headers: { Authorization: `Bearer ${t.access_token}` }, signal: AbortSignal.timeout(20_000) });
    if (!me.ok) throw new PlatformError(`linkedin userinfo ${me.status}`);
    const u = (await me.json()) as { sub: string; name?: string };
    return {
      accountRef: u.sub,
      accessToken: t.access_token,
      refreshToken: t.refresh_token,
      expiresAt: t.expires_in ? new Date(Date.now() + t.expires_in * 1000) : null,
      scopes: (t.scope || SCOPES()).split(/[ ,]+/).filter(Boolean),
      meta: { urn: `urn:li:person:${u.sub}`, name: u.name ?? "" },
    };
  },

  async refresh(conn) {
    if (!conn.refreshToken) throw new PlatformError("LinkedIn token expired and no refresh token is available — reconnect the account");
    const t = await tokenCall({ grant_type: "refresh_token", refresh_token: conn.refreshToken });
    return { accessToken: t.access_token, refreshToken: t.refresh_token ?? conn.refreshToken, expiresAt: t.expires_in ? new Date(Date.now() + t.expires_in * 1000) : null };
  },

  async publish(conn, input) {
    const author = String(conn.meta.urn);
    const warnings: string[] = [];
    let imageUrn = "";
    if (input.mediaUrl) {
      try {
        const img = await fetchOwnImage(input.mediaUrl);
        if (!img) warnings.push("image skipped (unsupported type or not hosted by this app)");
        else {
          const init = await platformFetch(conn, "https://api.linkedin.com/rest/images?action=initializeUpload", {
            method: "POST", headers: rest(conn, { "Content-Type": "application/json" }),
            body: JSON.stringify({ initializeUploadRequest: { owner: author } }),
          });
          const { value } = (await init.json()) as { value: { uploadUrl: string; image: string } };
          const put = await fetch(value.uploadUrl, { method: "PUT", headers: { Authorization: `Bearer ${conn.accessToken}`, "Content-Type": img.type }, body: new Uint8Array(img.buffer), signal: AbortSignal.timeout(30_000) });
          if (!put.ok) throw new PlatformError(`image upload ${put.status}`);
          imageUrn = value.image;
        }
      } catch (e) {
        if ((e as Error).name === "RateLimitedError") throw e;
        warnings.push(`image skipped: ${(e as Error).message}`);
      }
    }
    const body: Record<string, unknown> = {
      author,
      commentary: escapeLinkedIn(input.text),
      visibility: "PUBLIC",
      distribution: { feedDistribution: "MAIN_FEED", targetEntities: [], thirdPartyDistributionChannels: [] },
      lifecycleState: "PUBLISHED",
      isReshareDisabledByAuthor: false,
    };
    if (imageUrn) body.content = { media: { id: imageUrn } };
    const res = await platformFetch(conn, "https://api.linkedin.com/rest/posts", {
      method: "POST", headers: rest(conn, { "Content-Type": "application/json" }), body: JSON.stringify(body),
    });
    const id = res.headers.get("x-restli-id") || res.headers.get("x-linkedin-id");
    if (!id) throw new PlatformError("LinkedIn accepted the post but returned no id — check the platform before retrying", { outcomeUnknown: true });
    return { externalId: id, warnings };
  },

  async metrics(conn, externalId) {
    // Personal-profile impression/click analytics need a restricted LinkedIn program; social metadata is what's open.
    const res = await platformFetch(conn, `https://api.linkedin.com/rest/socialMetadata/${encodeURIComponent(externalId)}`, { headers: rest(conn) }, { safeToRetry: true });
    const j = (await res.json()) as { commentSummary?: { count?: number }; reactionSummaries?: Record<string, { count?: number }> };
    const reactions = Object.values(j.reactionSummaries ?? {}).reduce((a, r) => a + (r.count ?? 0), 0);
    return { impressions: 0, reach: 0, clicks: 0, engagements: reactions + (j.commentSummary?.count ?? 0), partial: ["impressions", "reach", "clicks"] };
  },

  async listComments(conn, externalId) {
    const res = await platformFetch(conn, `https://api.linkedin.com/rest/socialActions/${encodeURIComponent(externalId)}/comments?count=50`, { headers: rest(conn) }, { safeToRetry: true });
    const j = (await res.json()) as { elements?: { commentUrn?: string; "$URN"?: string; id?: string; actor?: string; message?: { text?: string }; created?: { time?: number } }[] };
    return (j.elements ?? []).map((e) => ({
      id: e.commentUrn ?? e["$URN"] ?? String(e.id),
      text: e.message?.text ?? "",
      authorId: e.actor?.replace("urn:li:person:", ""),
      createdAt: e.created?.time ? new Date(e.created.time).toISOString() : undefined,
    }));
  },

  async reply(conn, externalId, commentId, text) {
    const res = await platformFetch(conn, `https://api.linkedin.com/rest/socialActions/${encodeURIComponent(externalId)}/comments`, {
      method: "POST", headers: rest(conn, { "Content-Type": "application/json" }),
      body: JSON.stringify({ actor: String(conn.meta.urn), object: externalId, parentComment: commentId, message: { text: escapeLinkedIn(text) } }),
    });
    return { id: res.headers.get("x-restli-id") || "" };
  },
};
