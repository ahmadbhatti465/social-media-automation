import { openApiSpec } from "@/lib/public/openapi";

export const dynamic = "force-dynamic";

export function GET(req: Request) {
  const base = (process.env.APP_URL || new URL(req.url).origin).replace(/\/$/, "");
  return Response.json(openApiSpec(base), { headers: { "cache-control": "public, max-age=300" } });
}
