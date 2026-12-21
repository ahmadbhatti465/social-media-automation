import { json, readJson } from "@/lib/api-auth";
import { checkApiAuth } from "@/lib/api-tenant";
import { apiError, clientFor } from "@/lib/api-route";
import { generateKit, markKitFailed } from "@/lib/listings";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * Renders the launch kit: vertical video, carousel, flyer, email, GBP and
 * Marketplace copy. Slow (ffmpeg), so n8n calls it with a long timeout.
 */
export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const denied = await checkApiAuth(req, "write");
  if (denied) return denied;
  try {
    const { id } = await params;
    const body = await readJson<{ client?: string }>(req);
    const client = await clientFor(req, body.client || null);
    const result = await generateKit(client, id);
    return json({ listing_id: id, ...result });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const { id } = await params;
    await markKitFailed(id, message).catch(() => {});
    return apiError(err);
  }
}
