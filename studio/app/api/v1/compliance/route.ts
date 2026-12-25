import { json, readJson } from "@/lib/api-auth";
import { checkApiAuth } from "@/lib/api-tenant";
import { apiError, clientFor } from "@/lib/api-route";
import { checkCompliance } from "@/lib/compliance";
import { getContent } from "@/lib/queries";

export const dynamic = "force-dynamic";

/**
 * POST /api/v1/compliance
 *
 * The advertising gate for the workspace's country and industry, callable on its own so n8n can run it
 * before anything reaches the approval queue (workflow 28).
 *
 * Body: { text?, content_id?, client?, use_llm?, require_disclosures? }
 */
export async function POST(req: Request) {
  const denied = await checkApiAuth(req, "write");
  if (denied) return denied;
  try {
    const body = await readJson<{
      text?: string;
      content_id?: string;
      client?: string;
      use_llm?: boolean;
      require_disclosures?: boolean;
    }>(req);

    const client = await clientFor(req, body.client || null);

    let text = body.text || "";
    if (!text && body.content_id) {
      const item = await getContent(body.content_id, client.id);
      if (!item) throw new Error("content not found");
      text = [item.hook, item.caption, item.bio_line].filter(Boolean).join("\n");
    }
    if (!text.trim()) throw new Error("text or content_id is required");

    const result = await checkCompliance(text, client, {
      useLlm: body.use_llm !== false,
      requireDisclosures: body.require_disclosures !== false,
    });

    return json({ client: client.slug, ...result });
  } catch (err) {
    return apiError(err);
  }
}
