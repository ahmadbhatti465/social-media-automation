import { packFor, workspaceLabel } from "./industries";
import { prompt } from "./prompts";
import { assertConfigured, simulated } from "./providers";
import { tSql } from "./tenant";
import type { Client, Lead } from "./types";

const API = "https://api.vapi.ai";
const KEY = process.env.VAPI_API_KEY || "";
const APP_URL = (process.env.APP_URL || "http://localhost:3000").replace(/\/$/, "");

const CONFIGURED = Boolean(KEY && process.env.VAPI_PHONE_NUMBER_ID);
export const VAPI_MOCK = simulated(CONFIGURED);
/** Calls can be placed, or are simulated. */
export const VAPI_READY = CONFIGURED || VAPI_MOCK;

// Audit H5: this must match the route that actually handles Vapi tool calls and
// end-of-call reports (app/api/v1/calls/webhook). The old /api/webhooks/vapi
// path 404'd, so bookings, DNC opt-outs and reports were silently lost.
const WEBHOOK = `${APP_URL}/api/v1/calls/webhook`;

const TOOLS = [
  {
    type: "function",
    function: {
      name: "get_availability",
      description: "Get the next open appointment slots.",
      parameters: { type: "object", properties: {} },
    },
    server: { url: WEBHOOK, secret: process.env.VAPI_WEBHOOK_SECRET || "" },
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
    server: { url: WEBHOOK, secret: process.env.VAPI_WEBHOOK_SECRET || "" },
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
    server: { url: WEBHOOK, secret: process.env.VAPI_WEBHOOK_SECRET || "" },
  },
  {
    type: "function",
    function: {
      name: "transfer_to_human",
      description: "Transfer to the agent immediately when there is a buying signal or the caller asks.",
      parameters: { type: "object", properties: { reason: { type: "string" } } },
    },
    server: { url: WEBHOOK, secret: process.env.VAPI_WEBHOOK_SECRET || "" },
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
    server: { url: WEBHOOK, secret: process.env.VAPI_WEBHOOK_SECRET || "" },
  },
];

export async function assistantPayload(client: Client): Promise<Record<string, unknown>> {
  const basePrompt = await prompt(packFor(client.industry).prompts.call);
  const system =
    (basePrompt ||
      "You are a business's assistant. Disclose you are an AI in the first sentence.") +
    `\n\nBUSINESS\n${workspaceLabel(client)}\nOffer: ${client.offer}\nMarket: ${client.brand_json?.city ?? ""}\n`;

  return {
    name: `${client.name} Assistant`,
    firstMessage: `Hi, this is an AI assistant calling on behalf of ${client.name}. Is now an okay time?`,
    model: {
      provider: "openai",
      model: process.env.OPENAI_TEXT_MODEL || "gpt-4.1",
      temperature: 0.5,
      messages: [{ role: "system", content: system }],
    },
    voice: { provider: "vapi", voiceId: "Elliot" },
    transcriber: { provider: "deepgram", model: "nova-3", language: "en" },
    serverUrl: WEBHOOK,
    serverUrlSecret: process.env.VAPI_WEBHOOK_SECRET || "",
    recordingEnabled: true,
    endCallFunctionEnabled: true,
    maxDurationSeconds: 240,
    silenceTimeoutSeconds: 30,
    tools: TOOLS,
  };
}

export async function ensureAssistant(client: Client): Promise<string> {
  if (VAPI_MOCK) return `mock-assistant-${client.slug}`;

  // Audit H5: each tenant gets its own assistant, carrying its own name, prompt,
  // licence and webhook secret. The id is persisted on the client so we reuse
  // (and update) it rather than minting a new assistant on every call, and we no
  // longer share one global VAPI_ASSISTANT_ID across every workspace.
  const existing = (client.brand_json?.vapi_assistant_id as string) || "";
  const payload = await assistantPayload(client);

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

  assertConfigured(CONFIGURED, "Calls are");
  const assistantId = await ensureAssistant(client);
  const res = await fetch(`${API}/call`, {
    method: "POST",
    headers: { Authorization: `Bearer ${KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      assistantId,
      phoneNumberId: process.env.VAPI_PHONE_NUMBER_ID,
      customer: { number: lead.phone, name: lead.contact_name || "there" },
      metadata: { lead_id: lead.id, client_id: client.id },
    }),
  });
  if (!res.ok) throw new Error(`Vapi call failed: ${res.status} ${await res.text()}`);
  const data = (await res.json()) as { id: string };
  return { providerCallId: data.id, mode: "live" };
}
