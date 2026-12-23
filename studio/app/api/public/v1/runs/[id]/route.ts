import { withTenant } from "@/lib/tenant";
import { apiError, authPublic, isResponse, isUuid, toIso } from "@/lib/public/api";
import { runView } from "@/lib/public/views";

export const dynamic = "force-dynamic";

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await authPublic(req, "read");
  if (isResponse(auth)) return auth;
  const { id } = await params;
  if (!isUuid(id)) return apiError(404, "not_found", "run not found");
  const out = await withTenant(auth.clientId, async (db) => {
    const run = (await db.query(`SELECT * FROM runs WHERE id=$1 AND client_id=$2`, [id, auth.clientId])).rows[0];
    if (!run) return null;
    const steps = (await db.query(`SELECT kind, tool, status, message, created_at FROM run_steps WHERE run_id=$1 AND client_id=$2 ORDER BY seq LIMIT 500`, [id, auth.clientId])).rows;
    return { run, steps };
  });
  if (!out) return apiError(404, "not_found", "run not found");
  return Response.json({ ...runView(out.run), timeline: out.steps.map((s: any) => ({ kind: s.kind, tool: s.tool, status: s.status, message: s.message, created_at: toIso(s.created_at) })) });
}
