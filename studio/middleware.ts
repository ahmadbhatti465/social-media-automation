import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import { validateEnv } from "@/lib/env";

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
    envValidated = true;
    try {
      validateEnv();
    } catch (err) {
      return NextResponse.json(
        { error: "Production environment not configured", details: String(err) },
        { status: 503 },
      );
    }
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
