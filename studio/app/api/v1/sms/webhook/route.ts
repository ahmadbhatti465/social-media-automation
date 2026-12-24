import crypto from "node:crypto";

import { markDncByPhone } from "@/lib/leads";
import { isStopKeyword } from "@/lib/twilio";

export const dynamic = "force-dynamic";

/**
 * Twilio inbound-SMS webhook (audit H4). Honours opt-out keywords (STOP, etc.)
 * by marking every matching lead do-not-call. Requests are authenticated with
 * Twilio's X-Twilio-Signature so a third party cannot forge opt-outs or, worse,
 * spoof messages. Always replies with valid (empty) TwiML.
 */
export async function POST(req: Request) {
  const raw = await req.text();
  const params = new URLSearchParams(raw);

  if (!verifyTwilioSignature(req, params)) {
    return new Response("<Response/>", { status: 403, headers: { "Content-Type": "text/xml" } });
  }

  const from = params.get("From") || "";
  const body = params.get("Body") || "";

  if (from && isStopKeyword(body)) {
    try {
      await markDncByPhone(from, "SMS opt-out (STOP)");
    } catch (e) {
      console.error("[sms] opt-out failed", e);
    }
  }

  return new Response("<Response/>", { status: 200, headers: { "Content-Type": "text/xml" } });
}

/**
 * Validates Twilio's request signature: HMAC-SHA1 over the full URL followed by
 * each POST parameter name+value in alphabetical order, keyed by the auth token.
 * In mock/dev (no auth token) verification is skipped so local testing works.
 */
function verifyTwilioSignature(req: Request, params: URLSearchParams): boolean {
  const token = process.env.TWILIO_AUTH_TOKEN || "";
  if (process.env.MOCK_MODE === "true" || !token) return true;

  const signature = req.headers.get("x-twilio-signature") || "";
  if (!signature) return false;

  // The URL Twilio signed is the public one it posted to. Prefer APP_URL so a
  // proxy rewriting the host/scheme cannot change what we verify against.
  const base = (process.env.APP_URL || "").replace(/\/$/, "");
  const url = base ? `${base}/api/v1/sms/webhook` : req.url;

  const sorted = [...params.keys()].sort();
  let data = url;
  for (const key of sorted) data += key + params.get(key);

  const expected = crypto.createHmac("sha1", token).update(Buffer.from(data, "utf-8")).digest("base64");
  const a = Buffer.from(signature);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
