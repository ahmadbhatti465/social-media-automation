import { json, readJson } from "@/lib/api-auth";
import { checkApiAuth } from "@/lib/api-tenant";
import { apiError, clientFor } from "@/lib/api-route";
import { ideate } from "@/lib/content";
import { listContent } from "@/lib/queries";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const denied = await checkApiAuth(req, "read");
  if (denied) return denied;
  try {
    const url = new URL(req.url);
    const client = await clientFor(req);
    const statuses = url.searchParams.get("status");
    const limit = Math.min(Number(url.searchParams.get("limit") || 50) || 50, 200);
    const items = await listContent(
      client.id,
      statuses ? statuses.split(",").map((s) => s.trim()).filter(Boolean) : null,
      limit,
    );
    return json({ client: client.slug, count: items.length, items });
  } catch (err) {
    return apiError(err);
  }
}

/** POST /api/v1/content → drafts N ideas (status "idea"). Produce them next. */
export async function POST(req: Request) {
  const denied = await checkApiAuth(req, "write");
  if (denied) return denied;
  try {
    const body = await readJson<{ client?: string; count?: number; pillar?: string }>(req);
    const client = await clientFor(req, body.client || null);
    const count = Math.min(Math.max(Number(body.count || 3), 1), 10);
    const items = await ideate(client, count, body.pillar);
    return json({ client: client.slug, count: items.length, items }, { status: 201 });
  } catch (err) {
    return apiError(err);
  }
}
