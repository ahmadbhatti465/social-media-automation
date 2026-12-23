import { getAgent } from "@/lib/runtime/agents";
import { apiError, authPublic, isResponse, isUuid } from "@/lib/public/api";
import { agentView } from "@/lib/public/views";

export const dynamic = "force-dynamic";

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await authPublic(req, "read");
  if (isResponse(auth)) return auth;
  const { id } = await params;
  const a = isUuid(id) ? await getAgent(auth.clientId, id) : null;
  return a ? Response.json(agentView(a)) : apiError(404, "not_found", "agent not found");
}
