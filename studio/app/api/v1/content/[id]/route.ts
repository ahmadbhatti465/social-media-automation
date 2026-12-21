import { json, readJson } from "@/lib/api-auth";
import { checkApiAuth } from "@/lib/api-tenant";
import { apiError, clientFor, requireFound } from "@/lib/api-route";
import { updateContent } from "@/lib/content";
import { getContent } from "@/lib/queries";

export const dynamic = "force-dynamic";

export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const denied = await checkApiAuth(req, "read");
  if (denied) return denied;
  try {
    const { id } = await params;
    const client = await clientFor(req);
    const item = requireFound(await getContent(id, client.id), "content");
    return json({ item });
  } catch (err) {
    return apiError(err);
  }
}

export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const denied = await checkApiAuth(req, "write");
  if (denied) return denied;
  try {
    const { id } = await params;
    const body = await readJson<{
      client?: string;
      caption?: string;
      bio_line?: string;
      hashtags?: Record<string, string[]>;
      scheduled_at?: string | null;
      platform_targets?: string[];
    }>(req);
    const client = await clientFor(req, body.client || null);
    const item = await updateContent(client, id, body, null);
    return json({ item });
  } catch (err) {
    return apiError(err);
  }
}
