import { checkApiKey, json } from "@/lib/api-auth";
import { sql } from "@/lib/db";
import { MOCK_MODE } from "@/lib/ai";
import { purgeExpiredLoginTokens } from "@/lib/auth";
import { storageMode } from "@/lib/storage";

export const dynamic = "force-dynamic";

// Purge expired/unused login tokens at most once per hour (healthcheck hits
// this endpoint every 15s, so we throttle the cleanup).
let lastLoginTokenPurge = 0;

export async function GET(req: Request) {
  const started = Date.now();
  let db = "ok";
  let counts: Record<string, number> = {};
  let status = 200;

  // Periodic cleanup of expired login tokens.
  if (started - lastLoginTokenPurge > 60 * 60 * 1000) {
    lastLoginTokenPurge = started;
    await purgeExpiredLoginTokens().catch(() => {
      // Non-critical cleanup; don't fail healthcheck.
    });
  }

  try {
    const res = await sql<{
      clients: string;
      content: string;
      leads: string;
      pending: string;
    }>(`SELECT
         (SELECT count(*) FROM clients) AS clients,
         (SELECT count(*) FROM content_items) AS content,
         (SELECT count(*) FROM leads) AS leads,
         (SELECT count(*) FROM content_items WHERE status = 'pending_approval') AS pending`);

    const row = res.rows[0];
    counts = {
      clients: Number(row?.clients ?? 0),
      content: Number(row?.content ?? 0),
      leads: Number(row?.leads ?? 0),
      pending_approval: Number(row?.pending ?? 0),
    };
  } catch (err) {
    console.error("[health] db check failed:", err);
    db = "error";
    status = 503;
  }

  return json(
    {
      ok: status === 200,
      service: "rea-studio",
      db,
      // Business counts are only for callers holding the API key.
      ...(checkApiKey(req) === null && process.env.STUDIO_API_KEY ? { counts } : {}),
      mode: MOCK_MODE ? "mock" : "live",
      storage: storageMode(),
      latency_ms: Date.now() - started,
      at: new Date().toISOString(),
    },
    { status },
  );
}
