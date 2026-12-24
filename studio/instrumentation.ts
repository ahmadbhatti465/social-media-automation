import type { Instrumentation } from "next";

// Next also compiles this file for the edge runtime. Only imports inside a
// positive NEXT_RUNTIME check are left out there, so keep this shape.

/** Next.js calls this once per server process. */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    // Fail fast at process start in production: a deploy missing secrets or left
    // in mock/dev-login mode must crash here, not answer one 503 and then serve.
    const { validateEnv } = await import("./lib/env");
    validateEnv();
    const { startOps } = await import("./lib/ops/start");
    await startOps("studio-web");
  }
}

/** Every uncaught error from a page, server action or route handler. */
export const onRequestError: Instrumentation.onRequestError = async (error, request, ctx) => {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { captureError } = await import("./lib/ops/errors");
    // routePath is the pattern (/runs/[id]). The real URL and headers can hold tokens, so they are not recorded.
    await captureError(error, { source: "web", location: `${request.method} ${ctx.routePath}`, extra: { type: ctx.routeType } });
  }
};
