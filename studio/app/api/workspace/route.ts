import { getSessionUser, openWorkspace } from "@/lib/auth";
import { localPath } from "@/lib/team";

export const dynamic = "force-dynamic";

/** Links in emails come through here, so they open in the workspace they are about. */
export async function GET(req: Request): Promise<Response> {
  const q = new URL(req.url).searchParams;
  const go = (location: string) => new Response(null, { status: 303, headers: { location, "cache-control": "no-store" } });
  const user = await getSessionUser();
  if (!user) return go("/login");
  if (user.support) return go("/"); // a support session stays in the workspace it was opened for
  return (await openWorkspace(user.id, q.get("to") ?? "")) ? go(localPath(q.get("next") ?? "/")) : go("/?error=" + encodeURIComponent("You do not have access to that workspace."));
}
