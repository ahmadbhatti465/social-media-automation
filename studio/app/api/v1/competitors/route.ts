import { json, readJson } from "@/lib/api-auth";
import { checkApiAuth } from "@/lib/api-tenant";
import { apiError, clientFor } from "@/lib/api-route";
import { addCompetitor, latestReport, listCompetitors } from "@/lib/competitors";

export const dynamic = "force-dynamic";

/** GET → tracked competitors plus the latest ranked report. */
export async function GET(req: Request) {
  const denied = await checkApiAuth(req, "read");
  if (denied) return denied;
  try {
    const client = await clientFor(req);
    const [competitors, report] = await Promise.all([listCompetitors(client.id), latestReport(client.id)]);
    return json({ client: client.slug, competitors, report });
  } catch (err) {
    return apiError(err);
  }
}

/** POST {platform, handle, name?} → start tracking an account. */
export async function POST(req: Request) {
  const denied = await checkApiAuth(req, "write");
  if (denied) return denied;
  try {
    const body = await readJson<{ client?: string; platform?: string; handle?: string; name?: string }>(req);
    const client = await clientFor(req, body.client || null);
    const competitor = await addCompetitor(client, {
      platform: body.platform || "",
      handle: body.handle || "",
      name: body.name,
    });
    return json({ competitor }, { status: 201 });
  } catch (err) {
    return apiError(err);
  }
}
