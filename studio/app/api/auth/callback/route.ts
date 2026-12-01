import { consumeLoginToken, setSessionCookie } from "@/lib/auth";
import { redirect } from "next/navigation";

export async function GET(req: Request) {
  const token = new URL(req.url).searchParams.get("token") || "";
  const userId = token ? await consumeLoginToken(token) : null;
  if (!userId) redirect("/login?error=expired");
  await setSessionCookie(userId);
  redirect("/");
}
