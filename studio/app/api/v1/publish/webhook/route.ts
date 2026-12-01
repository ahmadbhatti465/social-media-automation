import { checkWebhook, json, readJson } from "@/lib/api-auth";
import { apiError } from "@/lib/api-route";
import { markPublishedFromWebhook } from "@/lib/content";

export const dynamic = "force-dynamic";

/**
 * Postiz calls this when a scheduled post goes live (and again on analytics
 * updates). n8n can relay it, or point Postiz straight here with the API key.
 */
export async function POST(req: Request) {
  const denied = checkWebhook(req, "POSTIZ_WEBHOOK_SECRET");
  if (denied) return denied;
  try {
    const body = await readJson<Record<string, any>>(req);
    const postId = String(
      body.postId ||
        body.post_id ||
        body.id ||
        body.post?.id ||
        body.data?.postId ||
        "",
    );
    if (!postId) throw new Error("missing post id");
    await markPublishedFromWebhook(postId, body);
    return json({ ok: true, post_id: postId });
  } catch (err) {
    return apiError(err);
  }
}
