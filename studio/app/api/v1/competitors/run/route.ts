import { json, readJson } from "@/lib/api-auth";
import { checkApiAuth } from "@/lib/api-tenant";
import { apiError, clientFor } from "@/lib/api-route";
import { runDaily } from "@/lib/competitors";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** Runs the competitor job now (the worker runs it daily): sync competitors → rank → analyse → draft ideas. */
export async function POST(req: Request) {
  const denied = await checkApiAuth(req, "write");
  if (denied) return denied;
  try {
    const body = await readJson<{ client?: string; ideas?: number; force?: boolean }>(req);
    const client = await clientFor(req, body.client || null);
    const report = await runDaily(client, { ideaCount: body.ideas, force: body.force });
    return json({
      client: client.slug,
      synced: report.sync.synced,
      errors: report.sync.errors,
      top: report.ranking.slice(0, 5),
      drafted: report.analysis.drafted_content_ids ?? [],
      report_id: report.id,
    });
  } catch (err) {
    return apiError(err);
  }
}
