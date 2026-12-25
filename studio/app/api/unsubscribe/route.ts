import { unsubscribe } from "@/lib/comms/email";

export const dynamic = "force-dynamic";

/** One-click unsubscribe (RFC 8058): mail apps POST here themselves. GET does nothing, because link scanners open every link. */
export async function POST(req: Request) {
  const ok = await unsubscribe(new URL(req.url).searchParams.get("t") || "");
  return new Response(ok ? "Unsubscribed" : "This link is not valid", { status: ok ? 200 : 400 });
}

export function GET(req: Request) {
  const t = new URL(req.url).searchParams.get("t") || "";
  return new Response(null, { status: 302, headers: { Location: `/unsubscribe?t=${encodeURIComponent(t)}` } });
}
