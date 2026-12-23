import { withTenant } from "@/lib/tenant";
import { authPublic, apiError, isResponse, isUuid } from "@/lib/public/api";
import { decodeCursor, pageLimit, paginate } from "@/lib/public/pagination";
import { runView } from "@/lib/public/views";

export const dynamic = "force-dynamic";
const STATUSES = ["QUEUED", "RUNNING", "AWAITING_APPROVAL", "SUCCEEDED", "FAILED", "CANCELED"];

export async function GET(req: Request) {
  const auth = await authPublic(req, "read");
  if (isResponse(auth)) return auth;
  const q = new URL(req.url).searchParams;
  let cursor;
  try { cursor = decodeCursor(q.get("cursor")); } catch { return apiError(422, "invalid_request", "invalid cursor"); }
  const status = q.get("status"), agent = q.get("agent_id");
  if (status && !STATUSES.includes(status)) return apiError(422, "invalid_request", "invalid status");
  if (agent && !isUuid(agent)) return apiError(422, "invalid_request", "invalid agent_id");
  const limit = pageLimit(q.get("limit"));
  const rows = await withTenant(auth.clientId, async (db) => (await db.query(
    `SELECT id, agent_id, status, mode, input, result, error, steps_count, cost_usd, created_at, finished_at FROM runs
      WHERE client_id=$1 AND ($2::text IS NULL OR status=$2) AND ($3::uuid IS NULL OR agent_id=$3)
        AND ($4::timestamptz IS NULL OR (created_at, id) < ($4::timestamptz, $5::uuid))
      ORDER BY created_at DESC, id DESC LIMIT $6`,
    [auth.clientId, status, agent, cursor?.t ?? null, cursor?.id ?? null, limit + 1])).rows);
  const { data, next_cursor } = paginate(rows, limit);
  return Response.json({ data: data.map(runView), next_cursor });
}
