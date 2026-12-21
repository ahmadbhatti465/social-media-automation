import { json, readJson } from "@/lib/api-auth";
import { checkApiAuth } from "@/lib/api-tenant";
import { apiError, clientFor } from "@/lib/api-route";
import { many } from "@/lib/db";
import { weeklyReport } from "@/lib/queries";
import { sendWeeklyReport } from "@/lib/reports";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const denied = await checkApiAuth(req, "read");
  if (denied) return denied;
  try {
    const client = await clientFor(req);
    const report = await weeklyReport(client.id);
    return json({ client: client.slug, report });
  } catch (err) {
    return apiError(err);
  }
}

/** Sends the weekly email. Recipients: body.to → REPORT_TO → client's team. */
export async function POST(req: Request) {
  const denied = await checkApiAuth(req, "write");
  if (denied) return denied;
  try {
    const body = await readJson<{ client?: string; to?: string[] }>(req);
    const client = await clientFor(req, body.client || null);

    let to = (body.to || []).filter(Boolean);
    if (!to.length && process.env.REPORT_TO) {
      to = process.env.REPORT_TO.split(",").map((s) => s.trim()).filter(Boolean);
    }
    if (!to.length) {
      const team = await many<{ email: string }>(
        `SELECT email FROM users WHERE client_id = $1 AND role IN ('owner','client')`,
        [client.id],
      );
      to = team.map((u) => u.email);
    }
    if (!to.length && process.env.DEV_LOGIN_EMAIL) to = [process.env.DEV_LOGIN_EMAIL];
    if (!to.length) throw new Error("no report recipients configured");

    const report = await sendWeeklyReport(client, to);
    return json({ client: client.slug, sent_to: to, report });
  } catch (err) {
    return apiError(err);
  }
}
