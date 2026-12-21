import { form, platformFetch } from "./http";
import { PlatformError, type Connection, type PlatformAdapter, type PlatformId } from "./types";

const V = () => process.env.META_GRAPH_VERSION || "v21.0";
const G = () => `https://graph.facebook.com/${V()}`;
const FB_SCOPES = "pages_show_list,pages_manage_posts,pages_read_engagement,pages_manage_engagement,read_insights";
const IG_SCOPES = `${FB_SCOPES},instagram_basic,instagram_content_publish,instagram_manage_comments,instagram_manage_insights`;

const bearer = (c: Connection) => ({ Authorization: `Bearer ${c.accessToken}` });
const post = (c: Connection, path: string, body: Record<string, string>) =>
  platformFetch(c, `${G()}${path}`, { method: "POST", headers: { ...bearer(c), "Content-Type": "application/x-www-form-urlencoded" }, body: form(body) });
const get = (c: Connection, path: string) => platformFetch(c, `${G()}${path}`, { headers: bearer(c) }, { safeToRetry: true });

async function graphGet(path: string, params: Record<string, string>) {
  const res = await fetch(`${G()}${path}?${form(params)}`, { signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new PlatformError(`meta ${res.status}: ${(await res.text()).slice(0, 200)}`, { status: res.status });
  return res.json();
}

/** Facebook Page (`meta`) and Instagram Business (`instagram`) share one Meta app and one login flow. */
export function metaAdapter(platform: Extract<PlatformId, "meta" | "instagram">): PlatformAdapter {
  const ig = platform === "instagram";
  return {
    platform,
    label: ig ? "Instagram" : "Facebook Page",
    configured: () => !!(process.env.META_APP_ID && process.env.META_APP_SECRET),

    authUrl: ({ state, redirectUri }) =>
      `https://www.facebook.com/${V()}/dialog/oauth?${form({ client_id: process.env.META_APP_ID!, redirect_uri: redirectUri, state, scope: ig ? IG_SCOPES : FB_SCOPES, response_type: "code" })}`,

    async exchange({ code, redirectUri }) {
      const app = { client_id: process.env.META_APP_ID!, client_secret: process.env.META_APP_SECRET! };
      const short = (await graphGet("/oauth/access_token", { ...app, redirect_uri: redirectUri, code })) as { access_token: string };
      const long = (await graphGet("/oauth/access_token", { ...app, grant_type: "fb_exchange_token", fb_exchange_token: short.access_token })) as { access_token: string };
      const pages = (await graphGet("/me/accounts", { access_token: long.access_token, fields: "id,name,access_token,instagram_business_account" })) as {
        data: { id: string; name: string; access_token: string; instagram_business_account?: { id: string } }[];
      };
      // Page tokens derived from a long-lived user token do not expire.
      const page = ig ? pages.data.find((p) => p.instagram_business_account) : pages.data[0];
      if (!page) throw new PlatformError(ig ? "No Facebook Page with a linked Instagram Business account was found for this login." : "No Facebook Page was found for this login.");
      return {
        accountRef: ig ? page.instagram_business_account!.id : page.id,
        accessToken: page.access_token,
        expiresAt: null,
        scopes: (ig ? IG_SCOPES : FB_SCOPES).split(","),
        meta: { pageId: page.id, pageName: page.name, igId: page.instagram_business_account?.id ?? "" },
      };
    },

    async refresh() {
      throw new PlatformError(`${ig ? "Instagram" : "Facebook"} access was revoked or expired — reconnect the account`);
    },

    async publish(conn, input) {
      const warnings: string[] = [];
      if (ig) {
        if (!input.mediaUrl) throw new PlatformError("Instagram posts need an image; this draft has none", { retryable: false });
        const c = await post(conn, `/${conn.accountRef}/media`, { image_url: input.mediaUrl, caption: input.text });
        const creation = ((await c.json()) as { id: string }).id;
        for (let i = 0; i < 8; i++) { // container must finish processing before publish
          const st = (await (await get(conn, `/${creation}?fields=status_code`)).json()) as { status_code?: string };
          if (st.status_code === "FINISHED") break;
          if (st.status_code === "ERROR" || st.status_code === "EXPIRED") throw new PlatformError(`Instagram rejected the image (${st.status_code})`);
          await new Promise((r) => setTimeout(r, 1500));
        }
        const p = await post(conn, `/${conn.accountRef}/media_publish`, { creation_id: creation });
        return { externalId: ((await p.json()) as { id: string }).id, warnings };
      }
      if (input.mediaUrl) {
        const r = await post(conn, `/${conn.accountRef}/photos`, { url: input.mediaUrl, caption: input.text, published: "true" });
        const j = (await r.json()) as { id: string; post_id?: string };
        return { externalId: j.post_id ?? j.id, warnings };
      }
      const r = await post(conn, `/${conn.accountRef}/feed`, { message: input.text });
      return { externalId: ((await r.json()) as { id: string }).id, warnings };
    },

    async metrics(conn, externalId) {
      const partial: string[] = [];
      let engagements = 0;
      let impressions = 0;
      let reach = 0;
      let clicks = 0;
      if (ig) {
        const m = (await (await get(conn, `/${externalId}?fields=like_count,comments_count`)).json()) as { like_count?: number; comments_count?: number };
        engagements = (m.like_count ?? 0) + (m.comments_count ?? 0);
        try {
          const ins = (await (await get(conn, `/${externalId}/insights?metric=reach,views`)).json()) as { data: { name: string; values: { value: number }[] }[] };
          for (const d of ins.data) { if (d.name === "reach") reach = d.values[0]?.value ?? 0; if (d.name === "views") impressions = d.values[0]?.value ?? 0; }
        } catch { partial.push("impressions", "reach"); }
        partial.push("clicks");
      } else {
        const m = (await (await get(conn, `/${externalId}?fields=reactions.summary(true).limit(0),comments.summary(true).limit(0),shares`)).json()) as {
          reactions?: { summary?: { total_count?: number } }; comments?: { summary?: { total_count?: number } }; shares?: { count?: number };
        };
        engagements = (m.reactions?.summary?.total_count ?? 0) + (m.comments?.summary?.total_count ?? 0) + (m.shares?.count ?? 0);
        try {
          const metric = process.env.META_FB_POST_METRICS || "post_impressions,post_impressions_unique,post_clicks";
          const ins = (await (await get(conn, `/${externalId}/insights?metric=${metric}`)).json()) as { data: { name: string; values: { value: number }[] }[] };
          for (const d of ins.data) {
            const v = d.values[0]?.value ?? 0;
            if (d.name === "post_impressions") impressions = v; else if (d.name === "post_impressions_unique") reach = v; else if (d.name === "post_clicks") clicks = v;
          }
        } catch { partial.push("impressions", "reach", "clicks"); }
      }
      return { impressions, reach, clicks, engagements, partial };
    },

    async listComments(conn, externalId) {
      const fields = ig ? "id,text,username,timestamp" : "id,message,from,created_time";
      const j = (await (await get(conn, `/${externalId}/comments?fields=${fields}&limit=50`)).json()) as {
        data?: { id: string; text?: string; message?: string; username?: string; from?: { id?: string; name?: string }; timestamp?: string; created_time?: string }[];
      };
      return (j.data ?? []).map((c) => ({
        id: c.id, text: c.text ?? c.message ?? "", authorId: c.from?.id, authorName: c.username ?? c.from?.name, createdAt: c.timestamp ?? c.created_time,
      }));
    },

    async reply(conn, _externalId, commentId, text) {
      const r = await post(conn, `/${commentId}/${ig ? "replies" : "comments"}`, { message: text });
      return { id: ((await r.json()) as { id?: string }).id ?? "" };
    },
  };
}
