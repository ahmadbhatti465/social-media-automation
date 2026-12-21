import { getSessionUser } from "@/lib/auth";
import { resolveClient } from "@/lib/queries";
import { withTenant } from "@/lib/tenant";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Server-Sent Events: tails agent_steps for one goal by `seq`.
 * Resume with the standard Last-Event-ID header (EventSource sends it automatically on reconnect).
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user) return new Response("unauthorized", { status: 401 });
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return new Response("bad id", { status: 400 });
  const client = await resolveClient(user);
  const owns = await withTenant(client.id, async (db) => (await db.query(`SELECT 1 FROM campaign_goals WHERE id=$1 AND client_id=$2`, [id, client.id])).rowCount);
  if (!owns) return new Response("not found", { status: 404 });

  let cursor = Number(req.headers.get("last-event-id") || new URL(req.url).searchParams.get("after") || 0) || 0;
  const enc = new TextEncoder();
  let timer: ReturnType<typeof setInterval> | undefined;
  let busy = false;

  const stream = new ReadableStream({
    start(controller) {
      const send = (chunk: string) => { try { controller.enqueue(enc.encode(chunk)); } catch { /* closed */ } };
      const tick = async () => {
        if (busy) return;
        busy = true;
        try {
          const { steps, status } = await withTenant(client.id, async (db) => ({
            steps: (await db.query(`SELECT seq, role, tool, risk_tier, message, status, latency_ms, cost_usd::float cost_usd, created_at FROM agent_steps WHERE goal_id=$1 AND seq>$2 ORDER BY seq LIMIT 100`, [id, cursor])).rows,
            status: (await db.query<{ status: string }>(`SELECT status FROM campaign_goals WHERE id=$1`, [id])).rows[0]?.status,
          }));
          for (const s of steps) { cursor = Number(s.seq); send(`id: ${s.seq}\nevent: step\ndata: ${JSON.stringify(s)}\n\n`); }
          send(`event: status\ndata: ${JSON.stringify({ status })}\n\n`);
          if (status === "COMPLETED" || status === "FAILED") { if (!steps.length) { clearInterval(timer); controller.close(); } }
        } catch { send(`event: error\ndata: {}\n\n`); } finally { busy = false; }
      };
      send(`retry: 3000\n\n`);
      void tick();
      timer = setInterval(tick, 1000);
      req.signal.addEventListener("abort", () => { clearInterval(timer); try { controller.close(); } catch {} });
    },
    cancel() { clearInterval(timer); },
  });
  return new Response(stream, { headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-cache, no-transform", Connection: "keep-alive", "X-Accel-Buffering": "no" } });
}
