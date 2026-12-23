import { startRun } from "@/lib/runtime/engine";
import { withTenant } from "@/lib/tenant";
import { apiError, authPublic, isResponse, isUuid, mapError } from "@/lib/public/api";
import { runView } from "@/lib/public/views";

export const dynamic = "force-dynamic";

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await authPublic(req, "agents:run");
  if (isResponse(auth)) return auth;
  const { id } = await params;
  if (!isUuid(id)) return apiError(404, "not_found", "agent not found");
  const body = (await req.json().catch(() => null)) as { instruction?: unknown; data?: unknown; dry_run?: unknown } | null;
  if (!body || typeof body.instruction !== "string") return apiError(422, "invalid_request", "instruction (string) is required");
  const key = req.headers.get("idempotency-key")?.trim();
  if (key && key.length > 200) return apiError(422, "invalid_request", "Idempotency-Key is too long");
  try {
    const { runId, created } = await startRun({
      clientId: auth.clientId, agentId: id, instruction: body.instruction, data: body.data,
      actor: { type: "api_key", id: auth.keyId }, idempotencyKey: key ? `api:${key}` : undefined, dryRun: body.dry_run === true,
    });
    const run = await withTenant(auth.clientId, async (db) => (await db.query(`SELECT * FROM runs WHERE id=$1 AND client_id=$2`, [runId, auth.clientId])).rows[0]);
    return Response.json(runView(run), { status: created ? 201 : 200, headers: { location: `/api/public/v1/runs/${runId}` } });
  } catch (e) { return mapError(e); }
}
