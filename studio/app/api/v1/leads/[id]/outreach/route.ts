import { json, readJson } from "@/lib/api-auth";
import { checkApiAuth } from "@/lib/api-tenant";
import { apiError, clientFor, requireFound } from "@/lib/api-route";
import { outreach } from "@/lib/leads";
import { getLead } from "@/lib/queries";

export const dynamic = "force-dynamic";

export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const denied = await checkApiAuth(req, "write");
  if (denied) return denied;
  try {
    const { id } = await params;
    const body = await readJson<{ channel?: "email" | "sms"; client?: string }>(req);
    const client = await clientFor(req, body.client || null);
    const lead = requireFound(await getLead(id, client.id), "lead");
    if (lead.client_id !== client.id) throw new Error("lead does not belong to client");

    const channel = body.channel === "email" ? "email" : "sms";
    const result = await outreach(client, lead, channel);
    return json({ lead_id: lead.id, ...result });
  } catch (err) {
    return apiError(err);
  }
}
