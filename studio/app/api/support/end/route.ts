import { cookies } from "next/headers";

import { getRealUser } from "@/lib/auth";
import { endSupportSession } from "@/lib/platform/admin";
import { SUPPORT_COOKIE } from "@/lib/platform/support";

export const dynamic = "force-dynamic";

/** The one write allowed during a support session (see middleware.ts). */
export async function POST(): Promise<Response> {
  const store = await cookies();
  const session = store.get(SUPPORT_COOKIE)?.value ?? "";
  store.delete(SUPPORT_COOKIE); // first: leaving must work even if the database is down
  const user = await getRealUser().catch(() => null);
  const clientId = user && session ? await endSupportSession(user.id, user.email, session).catch(() => null) : null;
  return new Response(null, { status: 303, headers: { location: clientId ? `/admin/workspaces/${clientId}` : "/" } });
}
