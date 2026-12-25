import { packFor, workspaceLabel } from "./industries";
import { prompt } from "./prompts";
import { assertCalls, phoneAccount } from "./comms/accounts";
import { CALL_LANGUAGES } from "./comms/messages";
import { countryName, languageName } from "./locale";
import { simulated } from "./providers";
import { tSql } from "./tenant";
import type { Client, Lead } from "./types";

const API = "https://api.vapi.ai";
const KEY = process.env.VAPI_API_KEY || "";
const APP_URL = (process.env.APP_URL || "http://localhost:3000").replace(/\/$/, "");

export const VAPI_MOCK = simulated(Boolean(KEY));

// Audit H5: this must match the route that actually handles Vapi tool calls and
// end-of-call reports (app/api/v1/calls/webhook). The old /api/webhooks/vapi
// path 404'd, so bookings, DNC opt-outs and reports were silently lost.
const WEBHOOK = `${APP_URL}/api/v1/calls/webhook`;

// The secret goes in a header we name, which our webhook checks (docs.vapi.ai/server-url/server-authentication).
const SERVER = { url: WEBHOOK, headers: { "X-Vapi-Secret": process.env.VAPI_WEBHOOK_SECRET || "" } };

const TOOLS = [
  {
    type: "function",
    function: {
      name: "get_availability",
      description: "Get the next open appointment slots.",
      parameters: { type: "object", properties: {} },
    },
    server: SERVER,
  },
  {
    type: "function",
    function: {
      name: "book_slot",
      description: "Book a slot. Pass an exact ISO datetime returned by get_availability.",
      parameters: {
        type: "object",
        properties: {
          slot_start: { type: "string", description: "ISO 8601 datetime" },
          notes: { type: "string" },
        },
        required: ["slot_start"],
      },
    },
    server: SERVER,
  },
  {
    type: "function",
    function: {
      name: "send_sms_summary",
      description: "Text the caller a confirmation with the booking details.",
      parameters: {
        type: "object",
        properties: { message: { type: "string" } },
        required: ["message"],
      },
    },
    server: SERVER,
  },
  {
    type: "function",
    function: {
      name: "mark_do_not_call",
      description: "Record an opt-out request. Call this immediately if asked to stop.",
      parameters: {
        type: "object",
        properties: { reason: { type: "string" } },
      },
    },
    server: SERVER,
  },
];

/** With a number to hand over to, the call really is transferred. Without one, a person is asked to ring back. */
const handoffTool = (number: string) => number
  ? { type: "transferCall", destinations: [{ type: "number", number }], function: { name: "transfer_to_human", description: "Transfer to a person when the caller asks for one or is ready to buy.", parameters: { type: "object", properties: {} } } }
  : { type: "function", function: { name: "transfer_to_human", description: "Ask the team to ring back when the caller wants a person.", parameters: { type: "object", properties: { reason: { type: "string" } } } }, server: SERVER };

export async function assistantPayload(client: Client, handoff = ""): Promise<Record<string, unknown>> {
  const lang = CALL_LANGUAGES[client.content_language];
  if (!lang) throw new Error(`The caller does not speak ${languageName(client.content_language)} yet. It speaks English, Spanish and French.`);
  const basePrompt = await prompt(packFor(client.industry).prompts.call);
  const system =
    (basePrompt ||
      "You are a business's assistant. Disclose you are an AI in the first sentence.") +
    `\n\nBUSINESS\n${workspaceLabel(client)}\nOffer: ${client.offer}\nMarket: ${[client.brand_json?.city, countryName(client.country)].filter(Boolean).join(", ")}\nSpeak ${languageName(client.content_language)} for the whole call. The opening line has already said that you are an AI and that the call is recorded.\n`;

  return {
    name: `${client.name} Assistant`,
    firstMessage: lang.opening(client.name),
    model: {
      provider: "openai",
      model: process.env.OPENAI_TEXT_MODEL || "gpt-4.1",
      temperature: 0.5,
      messages: [{ role: "system", content: system }],
      tools: [...TOOLS, handoffTool(handoff)],
    },
    voice: lang.voice,
    transcriber: lang.transcriber,
    server: SERVER,
    artifactPlan: { recordingEnabled: true },
    endCallFunctionEnabled: true,
    maxDurationSeconds: 240,
    silenceTimeoutSeconds: 30,
  };
}

export async function ensureAssistant(client: Client, handoff = ""): Promise<string> {
  if (VAPI_MOCK) return `mock-assistant-${client.slug}`;

  // Audit H5: each tenant gets its own assistant, carrying its own name, prompt,
  // licence and webhook secret. The id is persisted on the client so we reuse
  // (and update) it rather than minting a new assistant on every call, and we no
  // longer share one global VAPI_ASSISTANT_ID across every workspace.
  const existing = (client.brand_json?.vapi_assistant_id as string) || "";
  const payload = await assistantPayload(client, handoff);

  if (existing) {
    const res = await fetch(`${API}/assistant/${existing}`, {
      method: "PATCH",
      headers: { Authorization: `Bearer ${KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (res.ok) return existing;
    // A stale/deleted id (404) falls through to create a fresh one below.
  }

  const res = await fetch(`${API}/assistant`, {
    method: "POST",
    headers: { Authorization: `Bearer ${KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(`Vapi assistant failed: ${res.status} ${await res.text()}`);
  const data = (await res.json()) as { id: string };
  await persistAssistantId(client.id, data.id);
  return data.id;
}

/** Stores the per-tenant assistant id on the client's brand_json (tenant-scoped). */
async function persistAssistantId(clientId: string, assistantId: string): Promise<void> {
  await tSql(
    clientId,
    `UPDATE clients
        SET brand_json = jsonb_set(coalesce(brand_json, '{}'::jsonb), '{vapi_assistant_id}', to_jsonb($2::text), true)
      WHERE id = $1`,
    [clientId, assistantId],
  );
}

export async function startCall(
  lead: Lead,
  client: Client,
): Promise<{ providerCallId: string; mode: "mock" | "live" }> {
  if (!lead.phone) throw new Error("lead has no phone number");
  if (lead.dnc_at) throw new Error("lead is on do-not-call");

  if (VAPI_MOCK) {
    const id = `mock-call-${Math.random().toString(36).slice(2, 10)}`;
    console.info(`[vapi:mock] outbound call to ${lead.phone} (lead ${lead.id}) -> ${id}`);
    return { providerCallId: id, mode: "mock" };
  }

  assertCalls();
  const account = await phoneAccount(client.id);
  if (!account?.vapiNumberId) throw new Error("Connect your phone number under Settings > Calls, texts and email first.");
  const assistantId = await ensureAssistant(client, account.handoff);
  const res = await fetch(`${API}/call`, {
    method: "POST",
    headers: { Authorization: `Bearer ${KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      assistantId,
      phoneNumberId: account.vapiNumberId,
      customer: { number: lead.phone, name: lead.contact_name || "there" },
      metadata: { lead_id: lead.id, client_id: client.id },
    }),
  });
  if (!res.ok) throw new Error(`Vapi call failed: ${res.status} ${await res.text()}`);
  const data = (await res.json()) as { id: string };
  return { providerCallId: data.id, mode: "live" };
}
