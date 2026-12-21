import { json, readJson } from "@/lib/api-auth";
import { checkApiAuth } from "@/lib/api-tenant";
import { apiError, clientFor } from "@/lib/api-route";
import { ingestLead, scoreLead, type LeadInput } from "@/lib/leads";
import { listLeads } from "@/lib/queries";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const denied = await checkApiAuth(req, "read");
  if (denied) return denied;
  try {
    const url = new URL(req.url);
    const client = await clientFor(req);
    const status = url.searchParams.get("status");
    const limit = Math.min(Number(url.searchParams.get("limit") || 50) || 50, 200);
    const leads = await listLeads(client.id, { status: status || null, limit });
    return json({ client: client.slug, count: leads.length, leads });
  } catch (err) {
    return apiError(err);
  }
}

export async function POST(req: Request) {
  const denied = await checkApiAuth(req, "write");
  if (denied) return denied;
  try {
    const body = await readJson<LeadInput & { client?: string; score?: boolean }>(req);
    const client = await clientFor(req, body.client || null);
    const { lead, created } = await ingestLead(client, body);
    const scored = body.score === false ? lead : await scoreLead(client, lead);
    return json({ client: client.slug, created, lead: scored }, { status: created ? 201 : 200 });
  } catch (err) {
    return apiError(err);
  }
}
