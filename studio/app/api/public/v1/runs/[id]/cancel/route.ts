import { cancelRun } from "@/lib/runtime/engine";
import { withTenant } from "@/lib/tenant";
import { apiError, authPublic, isResponse, isUuid } from "@/lib/public/api";
import { runView } from "@/lib/public/views";

export const dynamic = "force-dynamic";

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await authPublic(req, "agents:run");
  if (isResponse(auth)) return auth;
  const { id } = await params;
  if (!isUuid(id)) return apiError(404, "not_found", "run not found");
  const get = () => withTenant(auth.clientId, async (db) => (await db.query(`SELECT * FROM runs WHERE id=$1 AND client_id=$2`, [id, auth.clientId])).rows[0]);
  if (!(await get())) return apiError(404, "not_found", "run not found");
  const ok = await cancelRun(auth.clientId, id, { type: "api_key", id: auth.keyId });
  if (!ok) return apiError(409, "not_cancelable", "the run has already finished");
  return Response.json(runView(await get()));
}
