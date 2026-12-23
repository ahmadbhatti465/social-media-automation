import { listAgents } from "@/lib/runtime/agents";
import { authPublic, isResponse } from "@/lib/public/api";
import { agentView } from "@/lib/public/views";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const auth = await authPublic(req, "read");
  if (isResponse(auth)) return auth;
  const agents = await listAgents(auth.clientId);
  return Response.json({ data: agents.map(agentView), next_cursor: null });
}
