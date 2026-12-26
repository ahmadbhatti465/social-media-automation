import { audit } from "@/lib/audit";
import { hasRole } from "@/lib/rbac";
import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { roleIn } from "@/lib/workspaces";
import { adapterFor } from "@/lib/platforms";
import { saveConnection } from "@/lib/platforms/connections";
import { cookieName, redirectUri, verifyState } from "@/lib/platforms/oauth";
import type { PlatformId } from "@/lib/platforms/types";

export const dynamic = "force-dynamic";

export async function GET(req: Request, { params }: { params: Promise<{ platform: string }> }) {
  const { platform } = await params;
  const url = new URL(req.url);
  const done = (qs: string) => {
    const res = NextResponse.redirect(`${url.origin}/command-center?${qs}`);
    res.cookies.set(cookieName(platform), "", { path: "/api/oauth", maxAge: 0 });
    return res;
  };
  const fail = (msg: string) => done(`error=${encodeURIComponent(msg)}`);

  const adapter = adapterFor(platform);
  if (!adapter) return fail("Unknown platform.");
  const providerError = url.searchParams.get("error_description") || url.searchParams.get("error");
  if (providerError) return fail(`${adapter.label} declined the connection: ${providerError}`.slice(0, 200));

  const code = url.searchParams.get("code");
  const state = verifyState(url.searchParams.get("state") || "");
  if (!code || !state || state.platform !== platform) return fail("The connection link expired. Please try again.");

  // The browser that started the flow (cookie nonce) must be the one finishing it, as the same signed-in user.
  const cookie = req.headers.get("cookie")?.split(/;\s*/).find((c) => c.startsWith(`${cookieName(platform)}=`));
  let saved: { nonce?: string; verifier?: string } = {};
  try { saved = JSON.parse(decodeURIComponent(cookie?.slice(cookieName(platform).length + 1) ?? "{}")); } catch { /* fallthrough */ }
  const user = await getSessionUser();
  if (!user || user.id !== state.userId || !hasRole(await roleIn(user.id, state.clientId), "admin") || saved.nonce !== state.nonce || !saved.verifier) {
    return fail("The connection could not be verified. Please try again.");
  }

  try {
    const result = await adapter.exchange({ code, redirectUri: redirectUri(platform), codeVerifier: saved.verifier });
    await saveConnection(state.clientId, platform as PlatformId, result);
    await audit({ clientId: state.clientId, actor: { type: "user", id: user.id }, action: "connection.connect", target: platform });
  } catch (e) {
    return fail(`Could not finish connecting ${adapter.label}: ${(e as Error).message}`.slice(0, 200));
  }
  return done(`saved=${encodeURIComponent(`${adapter.label} connected`)}`);
}
