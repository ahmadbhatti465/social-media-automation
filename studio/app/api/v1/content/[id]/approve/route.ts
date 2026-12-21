import { json, readJson } from "@/lib/api-auth";
import { checkApiAuth } from "@/lib/api-tenant";
import { apiError, clientFor } from "@/lib/api-route";
import { approve } from "@/lib/content";

export const dynamic = "force-dynamic";

/**
 * Approves and publishes. The compliance gate runs again here; a flagged item
 * cannot be approved through the API any more than it can in the UI.
 */
export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const denied = await checkApiAuth(req, "write");
  if (denied) return denied;
  try {
    const { id } = await params;
    const body = await readJson<{ client?: string; note?: string }>(req);
    const client = await clientFor(req, body.client || null);
    const result = await approve(client, id, null, body.note || "approved via API");
    return json({ content_id: id, ...result });
  } catch (err) {
    return apiError(err);
  }
}
