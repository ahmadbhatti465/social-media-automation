import { hasRole } from "@/lib/rbac";
import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { resolveClient } from "@/lib/queries";
import { adapterFor } from "@/lib/platforms";
import { cookieName, newNonce, newPkce, redirectUri, signState } from "@/lib/platforms/oauth";

export const dynamic = "force-dynamic";

export async function GET(req: Request, { params }: { params: Promise<{ platform: string }> }) {
  const { platform } = await params;
  const base = new URL(req.url).origin;
  const back = (msg: string) => NextResponse.redirect(`${base}/command-center?error=${encodeURIComponent(msg)}`);
  const user = await getSessionUser();
  if (!user) return NextResponse.redirect(`${base}/login`);
  if (!hasRole(user.role, "admin")) return back("Only workspace admins can connect accounts.");
  const adapter = adapterFor(platform);
  if (!adapter) return back("Unknown platform.");
  if (!adapter.configured()) return back(`${adapter.label} is not configured on this server (missing app credentials).`);

  const client = await resolveClient(user);
  const nonce = newNonce();
  const pkce = newPkce();
  const state = signState({ clientId: client.id, userId: user.id, platform, nonce, exp: Date.now() + 10 * 60_000 });
  const res = NextResponse.redirect(adapter.authUrl({ state, redirectUri: redirectUri(platform), codeChallenge: pkce.challenge }));
  res.cookies.set(cookieName(platform), JSON.stringify({ nonce, verifier: pkce.verifier }), {
    httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/api/oauth", maxAge: 600,
  });
  return res;
}
