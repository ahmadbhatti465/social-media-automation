import { json, readJson } from "@/lib/api-auth";
import { checkApiAuth } from "@/lib/api-tenant";
import { apiError, clientFor, requireFound } from "@/lib/api-route";
import { one } from "@/lib/db";
import { storePosts, type Competitor } from "@/lib/competitors";
import type { NormalizedPost } from "@/lib/competitor-sources";

export const dynamic = "force-dynamic";

/**
 * Manual / CSV-export path for platforms with no API access.
 * POST {competitor_id, followers?, posts:[{external_id,caption,likes,...}]}
 */
export async function POST(req: Request) {
  const denied = await checkApiAuth(req, "write");
  if (denied) return denied;
  try {
    const body = await readJson<{
      client?: string;
      competitor_id?: string;
      followers?: number;
      posts?: Partial<NormalizedPost>[];
    }>(req);
    const client = await clientFor(req, body.client || null);
    const comp = requireFound(
      await one<Competitor>(`SELECT * FROM competitors WHERE id = $1 AND client_id = $2`, [
        body.competitor_id,
        client.id,
      ]),
      "competitor",
    );
    const posts = (body.posts || []).slice(0, 200).map((p, i): NormalizedPost => ({
      external_id: String(p.external_id || p.url || `import-${Date.now()}-${i}`),
      url: String(p.url || ""),
      format: String(p.format || "post"),
      caption: String(p.caption || "").slice(0, 2000),
      posted_at: p.posted_at ? new Date(p.posted_at).toISOString() : null,
      likes: Math.max(0, Number(p.likes) || 0),
      comments: Math.max(0, Number(p.comments) || 0),
      shares: Math.max(0, Number(p.shares) || 0),
      views: Math.max(0, Number(p.views) || 0),
    }));
    const saved = await storePosts(comp, { followers: Number(body.followers) || 0, posts });
    return json({ saved });
  } catch (err) {
    return apiError(err);
  }
}
