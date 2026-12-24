import { json } from "@/lib/api-auth";
import { checkApiAuth } from "@/lib/api-tenant";
import { apiError, clientFor, requireFound } from "@/lib/api-route";
import { scoreLead } from "@/lib/leads";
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
    const client = await clientFor(req);
    const lead = requireFound(await getLead(id, client.id), "lead");
    if (lead.client_id !== client.id) throw new Error("lead does not belong to client");
    const scored = await scoreLead(client, lead);
    return json({ lead: scored });
  } catch (err) {
    return apiError(err);
  }
}
