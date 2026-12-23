import { audit } from "@/lib/audit";
import { getSessionUser } from "@/lib/auth";
import { exportWorkspace } from "@/lib/privacy";
import { resolveClient } from "@/lib/queries";
import { can } from "@/lib/rbac";

export const dynamic = "force-dynamic";

export async function GET() {
  const user = await getSessionUser();
  if (!user) return Response.json({ error: "unauthorized" }, { status: 401 });
  if (!can(user.role, "view_audit")) return Response.json({ error: "forbidden" }, { status: 403 });
  const client = await resolveClient(user);
  const data = await exportWorkspace(client.id);
  await audit({ clientId: client.id, actor: { type: "user", id: user.id }, action: "data.export" });
  return new Response(JSON.stringify(data, null, 2), {
    headers: { "content-type": "application/json", "content-disposition": `attachment; filename="workspace-export-${new Date().toISOString().slice(0, 10)}.json"`, "cache-control": "no-store" },
  });
}
