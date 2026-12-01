import { checkWebhook, json, readJson } from "@/lib/api-auth";
import { apiError } from "@/lib/api-route";
import { handleCallReport, handleToolCalls } from "@/lib/leads";

export const dynamic = "force-dynamic";

/**
 * Vapi server webhook.
 *
 * - `tool-calls` / `function-call` → run book_slot, get_availability, etc.
 *   and return `{ results: [{ toolCallId, result }] }`.
 * - `end-of-call-report` → store duration, outcome, summary and transcript
 *   metadata, then move the lead's status.
 *
 * Secured with the shared API key; configure the same header in Vapi.
 */
export async function POST(req: Request) {
  const denied = checkWebhook(req, "VAPI_WEBHOOK_SECRET", ["x-vapi-secret"]);
  if (denied) return denied;
  try {
    const body = await readJson<Record<string, any>>(req);
    const message = body.message || body;
    const type = String(message?.type || body.type || "");

    if (
      type === "tool-calls" ||
      type === "function-call" ||
      Array.isArray(message?.toolCallList) ||
      Array.isArray(message?.toolCalls)
    ) {
      const result = await handleToolCalls(body);
      return json(result);
    }

    if (type === "end-of-call-report" || type === "call-ended") {
      await handleCallReport(message);
      return json({ ok: true, handled: "end-of-call-report" });
    }

    return json({ ok: true, ignored: type || "unknown" });
  } catch (err) {
    return apiError(err);
  }
}
