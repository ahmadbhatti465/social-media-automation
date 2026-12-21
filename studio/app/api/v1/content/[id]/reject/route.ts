import { json, readJson } from "@/lib/api-auth";
import { checkApiAuth } from "@/lib/api-tenant";
import { apiError, clientFor } from "@/lib/api-route";
import { reject } from "@/lib/content";

export const dynamic = "force-dynamic";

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
    await reject(client, id, null, body.note || "rejected via API");
    return json({ content_id: id, status: "rejected" });
  } catch (err) {
    return apiError(err);
  }
}
