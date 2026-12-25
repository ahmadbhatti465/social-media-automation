import { audit } from "../audit";
import { decryptSecret, encryptSecret } from "../crypto";
import { hasCallsAddon } from "../billing/subscriptions";
import { assertConfigured, simulated } from "../providers";
import { withTenant } from "../tenant";
import type { Client } from "../types";
import { parsePhone } from "./phone";

const VAPI_KEY = process.env.VAPI_API_KEY || "";
const appUrl = () => (process.env.APP_URL || "http://localhost:3000").replace(/\/$/, "");
/** The public address Twilio posts replies to, and signs. */
export const smsWebhookUrl = () => `${appUrl()}/api/v1/sms/webhook`;

export interface PhoneAccount { accountSid: string; authToken: string; number: string; numberSid: string; vapiNumberId: string; handoff: string }

export async function phoneAccount(clientId: string): Promise<PhoneAccount | null> {
  const r = await withTenant(clientId, async (db) => (await db.query(`SELECT * FROM phone_accounts WHERE client_id=$1`, [clientId])).rows[0]);
  return r ? { accountSid: r.account_sid, authToken: decryptSecret(r.auth_token_enc), number: r.phone_number, numberSid: r.phone_number_sid, vapiNumberId: r.vapi_number_id, handoff: r.handoff_number } : null;
}

const twilio = async (sid: string, token: string, path: string, form?: Record<string, string>): Promise<any> => {
  const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/${path}`, {
    method: form ? "POST" : "GET",
    headers: { Authorization: `Basic ${Buffer.from(`${sid}:${token}`).toString("base64")}`, ...(form ? { "Content-Type": "application/x-www-form-urlencoded" } : {}) },
    body: form ? new URLSearchParams(form) : undefined,
    signal: AbortSignal.timeout(15_000),
  });
  if (res.status === 401 || res.status === 404) throw new Error("Twilio did not accept that Account SID and Auth Token.");
  if (!res.ok) throw new Error(`Twilio refused the request (${res.status}). Try again.`);
  return res.json();
};

const vapi = (path: string, method: string, body?: unknown) =>
  fetch(`https://api.vapi.ai${path}`, { method, headers: { Authorization: `Bearer ${VAPI_KEY}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(20_000) });

export interface PhoneInput { accountSid: string; authToken: string; number: string; handoff: string }

/** Checks that the number belongs to that Twilio account, points its replies at us and, when calls are available, registers it for calling. */
export async function connectPhone(client: Pick<Client, "id" | "country">, userId: string, i: PhoneInput): Promise<void> {
  const number = parsePhone(i.number, client.country);
  if (!number) throw new Error("Enter your Twilio number with its country code, such as +1 512 555 0142.");
  const handoff = i.handoff.trim() ? parsePhone(i.handoff, client.country) : null;
  if (i.handoff.trim() && !handoff) throw new Error("The number for a real person is not valid.");
  if (!/^AC[0-9a-f]{32}$/i.test(i.accountSid.trim())) throw new Error("The Account SID starts with AC and has 34 characters.");
  if (i.authToken.trim().length < 16) throw new Error("Enter the Auth Token from your Twilio console.");
  const sid = i.accountSid.trim(), token = i.authToken.trim();

  const old = await phoneAccount(client.id);
  let numberSid = "", vapiNumberId = old?.number === number.e164 ? old.vapiNumberId : "";
  if (process.env.MOCK_MODE !== "true") {
    const found = (await twilio(sid, token, `IncomingPhoneNumbers.json?PhoneNumber=${encodeURIComponent(number.e164)}`)).incoming_phone_numbers?.[0];
    if (!found) throw new Error("That number is not in this Twilio account.");
    numberSid = found.sid;
    if (VAPI_KEY && !vapiNumberId) {
      const res = await vapi("/phone-number", "POST", { provider: "twilio", number: number.e164, twilioAccountSid: sid, twilioAuthToken: token, smsEnabled: false, name: `ws-${client.id.slice(0, 8)}` });
      if (!res.ok) throw new Error(`The calling service could not add this number (${res.status}).`);
      vapiNumberId = ((await res.json()) as { id: string }).id;
    }
    await twilio(sid, token, `IncomingPhoneNumbers/${numberSid}.json`, { SmsUrl: smsWebhookUrl(), SmsMethod: "POST" });
  }
  try {
    await withTenant(client.id, (db) => db.query(
      `INSERT INTO phone_accounts (client_id, account_sid, auth_token_enc, phone_number, phone_number_sid, vapi_number_id, handoff_number)
       VALUES ($1,$2,$3,$4,$5,$6,$7)
       ON CONFLICT (client_id) DO UPDATE SET account_sid=$2, auth_token_enc=$3, phone_number=$4, phone_number_sid=$5, vapi_number_id=$6, handoff_number=$7, updated_at=now()`,
      [client.id, sid, encryptSecret(token), number.e164, numberSid, vapiNumberId, handoff?.e164 ?? ""]));
  } catch (e) {
    if ((e as { code?: string }).code === "23505") throw new Error("That number is already connected to another workspace.");
    throw e;
  }
  await audit({ clientId: client.id, actor: { type: "user", id: userId }, action: "phone.connect", target: number.e164 });
}

export async function disconnectPhone(clientId: string, userId: string): Promise<void> {
  const a = await phoneAccount(clientId);
  if (!a) return;
  // Best effort: a number the customer already gave up must not keep them from disconnecting here.
  if (process.env.MOCK_MODE !== "true") {
    if (a.numberSid) await twilio(a.accountSid, a.authToken, `IncomingPhoneNumbers/${a.numberSid}.json`, { SmsUrl: "" }).catch((e) => console.warn("[phone] could not clear the Twilio webhook", (e as Error).message));
    if (a.vapiNumberId && VAPI_KEY) await vapi(`/phone-number/${a.vapiNumberId}`, "DELETE").catch((e) => console.warn("[phone] could not remove the number from Vapi", (e as Error).message));
  }
  await withTenant(clientId, (db) => db.query(`DELETE FROM phone_accounts WHERE client_id=$1`, [clientId]));
  await audit({ clientId, actor: { type: "user", id: userId }, action: "phone.disconnect", target: a.number });
}

const NO_ADDON = "Calls and texts are an add-on. Turn it on under Settings > Billing & usage.";

/** Why this workspace cannot send texts yet; "" when it can. */
export async function textsUnavailable(clientId: string): Promise<string> {
  if (!(await hasCallsAddon(clientId))) return NO_ADDON;
  const a = await phoneAccount(clientId);
  return a || simulated(false) ? "" : "Connect your phone number under Settings > Calls, texts and email first.";
}

export interface SmsResult { sid: string; mode: "mock" | "live" }

/** Sends from the workspace's own number. */
export async function sendSms(clientId: string, to: string, body: string): Promise<SmsResult> {
  if (!to) throw new Error("no destination number");
  const a = await phoneAccount(clientId);
  if (simulated(!!a)) {
    console.info(`[twilio:mock] -> ${to}: ${body.slice(0, 120)}`);
    return { sid: `mock-sms-${Math.random().toString(36).slice(2, 10)}`, mode: "mock" };
  }
  const why = await textsUnavailable(clientId);
  if (!a || why) throw Object.assign(new Error(why), { retryable: false });
  const data = await twilio(a.accountSid, a.authToken, "Messages.json", { To: to, From: a.number, Body: body });
  return { sid: data.sid, mode: "live" };
}

/** Calls work on this server at all. */
export const CALLS_ON_SERVER = Boolean(VAPI_KEY) || simulated(false);

/** Why this workspace cannot place calls yet; "" when it can. */
export async function callsUnavailable(clientId: string): Promise<string> {
  if (!CALLS_ON_SERVER) return "Calls are not set up on this server.";
  if (process.env.MOCK_MODE === "true") return "";
  if (!(await hasCallsAddon(clientId))) return NO_ADDON;
  const a = await phoneAccount(clientId);
  if (!a) return simulated(false) ? "" : "Connect your phone number under Settings > Calls, texts and email first.";
  return a.vapiNumberId || simulated(false) ? "" : "Reconnect your phone number: it is not registered for calls yet.";
}
export const assertCalls = () => assertConfigured(CALLS_ON_SERVER, "Calls are");
