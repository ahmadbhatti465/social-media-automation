import { decideApproval } from "@/lib/runtime/approvals";
import { apiError, authPublic, isResponse, isUuid } from "@/lib/public/api";

export const dynamic = "force-dynamic";

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await authPublic(req, "approve");
  if (isResponse(auth)) return auth;
  const { id } = await params;
  if (!isUuid(id)) return apiError(404, "not_found", "approval not found");
  const body = (await req.json().catch(() => null)) as { decision?: unknown; note?: unknown } | null;
  if (!body || (body.decision !== "approved" && body.decision !== "rejected")) return apiError(422, "invalid_request", "decision must be 'approved' or 'rejected'");
  // An API key acts as an `approver` — never higher — and is identified by its key id.
  const err = await decideApproval(auth.clientId, id, { id: auth.keyId, role: "approver", via: "api_key" }, body.decision, typeof body.note === "string" ? body.note : "");
  if (!err) return Response.json({ id, status: body.decision });
  return /already decided|expired/.test(err) ? apiError(409, "already_decided", err) : apiError(403, "forbidden", err);
}
