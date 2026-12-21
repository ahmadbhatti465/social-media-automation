import { json, readJson } from "@/lib/api-auth";
import { checkApiAuth } from "@/lib/api-tenant";
import { apiError, clientFor } from "@/lib/api-route";
import { produce } from "@/lib/content";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** Generates copy, media and the compliance review for one idea. */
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
    const item = await produce(client, id);
    return json({ item });
  } catch (err) {
    return apiError(err);
  }
}
