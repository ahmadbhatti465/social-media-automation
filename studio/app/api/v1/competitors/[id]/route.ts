import { json } from "@/lib/api-auth";
import { checkApiAuth } from "@/lib/api-tenant";
import { apiError, clientFor } from "@/lib/api-route";
import { removeCompetitor } from "@/lib/competitors";

export const dynamic = "force-dynamic";

export async function DELETE(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const denied = await checkApiAuth(req, "write");
  if (denied) return denied;
  try {
    const { id } = await ctx.params;
    const client = await clientFor(req);
    await removeCompetitor(client, id);
    return json({ deleted: id });
  } catch (err) {
    return apiError(err);
  }
}
