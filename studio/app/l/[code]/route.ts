import { followLink } from "@/lib/links";
import { visitor } from "@/lib/visitor";

export const dynamic = "force-dynamic";

const go = async (params: Promise<{ code: string }>, count: boolean) => {
  const to = await followLink((await params).code.toLowerCase(), await visitor(), count);
  // no-store, or a browser would skip us the next time and the visit would not count.
  return to
    ? new Response(null, { status: 302, headers: { Location: to, "Cache-Control": "no-store", "Referrer-Policy": "strict-origin" } })
    : new Response("This link no longer works.", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
};

export const GET = (_req: Request, c: { params: Promise<{ code: string }> }) => go(c.params, true);
export const HEAD = (_req: Request, c: { params: Promise<{ code: string }> }) => go(c.params, false);
