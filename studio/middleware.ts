import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import { validateEnv } from "@/lib/env";

/** Same value as SUPPORT_COOKIE in lib/platform/support.ts, which needs Node and can't be imported here. */
const SUPPORT_COOKIE = "rea_support";
/** Same value as COOKIE in lib/auth.ts. */
const SESSION_COOKIE = "rea_session";

/**
 * Validate production environment on the first request. Fails fast in
 * production when required secrets are missing or dev/mock mode is left on.
 *
 * Placed in middleware (not layout) so `next build` is not blocked by local
 * dev values, while the production container still fails fast at runtime.
 */
let envValidated = false;

export function middleware(request: NextRequest) {
  if (!envValidated) {
    try {
      validateEnv();
      // Only latch after a clean pass; a misconfigured deploy keeps getting 503,
      // it does not slip through on the second request.
      envValidated = true;
    } catch (err) {
      return NextResponse.json(
        { error: "Production environment not configured", details: String(err) },
        { status: 503 },
      );
    }
  }

  // Support sessions are read-only. Refusing every write here covers all server actions and
  // routes, including ones added later, without relying on each to check.
  if (request.cookies.has(SUPPORT_COOKIE) && !["GET", "HEAD", "OPTIONS"].includes(request.method) && request.nextUrl.pathname !== "/api/support/end") {
    return NextResponse.json({ error: "This is a read-only support session. End it to make changes." }, { status: 403 });
  }

  // Visitors who are not signed in see the website at "/"; everyone else sees their dashboard.
  if (request.nextUrl.pathname === "/" && !request.cookies.has(SESSION_COOKIE)) return NextResponse.rewrite(new URL("/welcome", request.url));

  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
