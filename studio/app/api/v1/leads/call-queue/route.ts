import { json } from "@/lib/api-auth";
import { checkApiAuth } from "@/lib/api-tenant";
import { apiError, clientFor } from "@/lib/api-route";
import { callQueue } from "@/lib/leads";

export const dynamic = "force-dynamic";

/** The caller's dial list: scored leads, inside quiet hours, under the retry cap. */
export async function GET(req: Request) {
  const denied = await checkApiAuth(req, "read");
  if (denied) return denied;
  try {
    const client = await clientFor(req);
    const url = new URL(req.url);
    const limit = Math.min(Number(url.searchParams.get("limit") || 10) || 10, 50);
    const leads = await callQueue(client, limit);
    return json({
      client: client.slug,
      count: leads.length,
      quiet_hours_ok: leads.length > 0,
      leads,
    });
  } catch (err) {
    return apiError(err);
  }
}
