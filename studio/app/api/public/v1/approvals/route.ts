import { listPendingApprovals } from "@/lib/runtime/approvals";
import { authPublic, isResponse } from "@/lib/public/api";
import { approvalView } from "@/lib/public/views";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const auth = await authPublic(req, "read");
  if (isResponse(auth)) return auth;
  const items = await listPendingApprovals(auth.clientId);
  return Response.json({ data: items.map(approvalView), next_cursor: null });
}
