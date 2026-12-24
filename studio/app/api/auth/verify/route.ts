import { redirect } from "next/navigation";

import { verifyEmail } from "@/lib/auth";

/** Confirms an email-verification link sent at signup (audit C4). */
export async function GET(req: Request) {
  const token = new URL(req.url).searchParams.get("token") || "";
  const clientId = token ? await verifyEmail(token) : null;
  if (!clientId) redirect("/login?error=verify-expired");
  redirect("/login?verified=1");
}
