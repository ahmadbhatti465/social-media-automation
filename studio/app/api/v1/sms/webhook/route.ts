import crypto from "node:crypto";

import { smsWebhookUrl } from "@/lib/comms/accounts";
import { accountByNumber } from "@/lib/comms/gate";
import { isStopKeyword } from "@/lib/comms/phone";
import { decryptSecret } from "@/lib/crypto";
import { markDncByPhone } from "@/lib/leads";

export const dynamic = "force-dynamic";

const xml = (status: number) => new Response("<Response/>", { status, headers: { "Content-Type": "text/xml" } });

/**
 * Replies to a workspace's own Twilio number. The number that was texted says
 * whose it is; that workspace's token must have signed the request. "Stop" opts
 * the sender out of that workspace only. Always answers with empty TwiML.
 */
export async function POST(req: Request) {
  const params = new URLSearchParams(await req.text());
  const account = await accountByNumber(params.get("To") || "");
  if (!account) return xml(403);
  if (process.env.MOCK_MODE !== "true" && !signedBy(decryptSecret(account.auth_token_enc), req, params)) return xml(403);

  if (isStopKeyword(params.get("Body") || "")) {
    // If saving fails, let it: an error makes Twilio log and retry, a 200 would lose the opt-out.
    await markDncByPhone(account.client_id, params.get("From") || "", "SMS opt-out (STOP)");
  }
  return xml(200);
}

/** Twilio's signature: HMAC-SHA1 over the full URL and every parameter's name and value in name order. */
function signedBy(token: string, req: Request, params: URLSearchParams): boolean {
  let data = smsWebhookUrl(); // the address we gave Twilio; a proxy may have changed the one we see
  for (const key of [...params.keys()].sort()) data += key + params.get(key);
  const expected = Buffer.from(crypto.createHmac("sha1", token).update(data, "utf8").digest("base64"));
  const given = Buffer.from(req.headers.get("x-twilio-signature") || "");
  return given.length === expected.length && crypto.timingSafeEqual(given, expected);
}
