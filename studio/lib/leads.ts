import type { QueryResultRow } from "pg";

import * as ai from "./ai";
import { CALL_USD_PER_MINUTE, callMinutes, SMS_USD_PER_SEGMENT, smsSegments } from "./billing/comms";
import { guardLegacySpend, meterLegacy } from "./billing/legacy";
import { recordBillableSafe } from "./billing/meter";
import { recordCost } from "./costs";
import { one } from "./db";
import { sendEmail } from "./email";
import { packFor } from "./industries";
import { getLead } from "./queries";
import { tOne, tMany, tSql, sOne, sMany, sSql } from "./tenant";
import { atLocalHour, fromLocalInput, localTime } from "./time";
import { areaCodeTimezone, quietHoursOk, sendSms, toE164 } from "./twilio";
import type { Client, Lead } from "./types";
import { startCall as vapiStartCall } from "./vapi";

// Per-call tenant/system bindings. Shadowed as local one/many/sql inside each
// function so the existing query bodies run under RLS (app.client_id / app.system)
// without being rewritten. Each call is its own short transaction.
const bindTenant = (clientId: string) => ({
  one: <T extends QueryResultRow = QueryResultRow>(t: string, p: unknown[] = []) => tOne<T>(clientId, t, p),
  many: <T extends QueryResultRow = QueryResultRow>(t: string, p: unknown[] = []) => tMany<T>(clientId, t, p),
  sql: <T extends QueryResultRow = QueryResultRow>(t: string, p: unknown[] = []) => tSql<T>(clientId, t, p),
});
const systemBind = {
  one: <T extends QueryResultRow = QueryResultRow>(t: string, p: unknown[] = []) => sOne<T>(t, p),
  many: <T extends QueryResultRow = QueryResultRow>(t: string, p: unknown[] = []) => sMany<T>(t, p),
  sql: <T extends QueryResultRow = QueryResultRow>(t: string, p: unknown[] = []) => sSql<T>(t, p),
};

export interface LeadInput {
  source?: string;
  contact_name?: string;
  business_name?: string;
  email?: string;
  phone?: string;
  city?: string;
  address?: string;
  website?: string;
  notes?: string;
  consent_basis?: string;
}

export async function ingestLead(
  client: Client,
  input: LeadInput,
): Promise<{ lead: Lead; created: boolean }> {
  const { one, sql } = bindTenant(client.id);
  const email = (input.email || "").trim().toLowerCase();
  const phone = input.phone ? toE164(input.phone) : "";
  if (!email && !phone) throw new Error("a lead needs an email or phone number");

  const existing = await one<Lead>(
    `SELECT * FROM leads
      WHERE client_id = $1
        AND (($2 <> '' AND lower(email) = $2) OR ($3 <> '' AND phone = $3))
      LIMIT 1`,
    [client.id, email, phone],
  );
  if (existing) {
    await sql(`UPDATE leads SET updated_at = now() WHERE id = $1`, [existing.id]);
    return { lead: existing, created: false };
  }

  const lead = await one<Lead>(
    `INSERT INTO leads
       (client_id, source, contact_name, business_name, email, phone, city, address, website, notes, consent_basis, status)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'new')
     RETURNING *`,
    [
      client.id,
      input.source || "manual",
      input.contact_name || "",
      input.business_name || "",
      email,
      phone,
      input.city || "",
      input.address || "",
      input.website || "",
      input.notes || "",
      input.consent_basis || "",
    ],
  );

  await sql(
    `INSERT INTO lead_events (lead_id, type, payload) VALUES ($1, 'lead_captured', $2)`,
    [lead!.id, JSON.stringify({ source: input.source || "manual" })],
  );

  return { lead: lead!, created: true };
}

/**
 * Audit H4 (TCPA): quiet hours follow the recipient's local time, inferred from
 * their phone's area code and falling back to the workspace timezone. Returns
 * false (fail closed) when the local time is outside 8am–8pm or unknowable.
 */
function recipientQuietHoursOk(lead: Lead, client: Client): boolean {
  return quietHoursOk(areaCodeTimezone(lead.phone) || client.timezone || "");
}

/** Audit H4: no live SMS/call without recorded consent and no active opt-out. */
function assertContactConsent(lead: Lead): void {
  if (lead.dnc_at) throw new Error("lead is on do-not-call");
  if (!lead.consent_basis || !lead.consent_basis.trim()) {
    throw new Error("no consent on file — contact blocked");
  }
}

/** Sends a text, then records its cost and charges for it, per segment. */
async function sendChargedSms(clientId: string, to: string, body: string): Promise<void> {
  const res = await sendSms(to, body);
  const segments = smsSegments(body);
  const mock = res.mode === "mock";
  await recordCost({ clientId, pipeline: "sms", provider: mock ? "mock" : "twilio", units: segments, costUsd: mock ? 0 : segments * SMS_USD_PER_SEGMENT });
  await recordBillableSafe({ clientId, kind: "usage.sms_segment", quantity: segments, ref: res.sid, idempotencyKey: `usage:sms:${res.sid}` });
}

export async function scoreLead(client: Client, lead: Lead): Promise<Lead> {
  const { one } = bindTenant(client.id);
  await guardLegacySpend(client);
  const result = await ai.scoreLead(client, lead);
  const updated = await one<Lead>(
    `UPDATE leads
        SET score = $2, score_reasons = $3,
            status = CASE WHEN status = 'new' AND $2 >= 60 THEN 'qualified' ELSE status END
      WHERE id = $1
      RETURNING *`,
    [lead.id, result.score, JSON.stringify(result.reasons)],
  );
  await recordCost({
    clientId: client.id,
    pipeline: "llm",
    provider: "openai",
    units: 1,
    costUsd: 0.005,
  });
  await meterLegacy(client.id, "lead_score", lead.id);
  return updated ?? lead;
}

export async function outreach(
  client: Client,
  lead: Lead,
  channel: "email" | "sms",
): Promise<{ channel: string; mode: string; body: string }> {
  const { sql } = bindTenant(client.id);
  if (lead.dnc_at) throw new Error("lead is on do-not-call");

  await guardLegacySpend(client);

  const copy = await ai.writeOutreach(client, lead, channel);

  if (channel === "sms") {
    if (!lead.phone) throw new Error("lead has no phone number");
    assertContactConsent(lead);
    if (!recipientQuietHoursOk(lead, client)) throw new Error("outside quiet hours (8am–8pm recipient local time)");
    await sendChargedSms(client.id, lead.phone, copy.body);
  } else {
    if (!lead.email) throw new Error("lead has no email");
    const res = await sendEmail({
      to: lead.email,
      subject: copy.subject || "Quick question",
      html: `<p>${copy.body.replace(/\n/g, "<br/>")}</p>`,
      text: copy.body,
    });
    await recordCost({
      clientId: client.id,
      pipeline: "email",
      provider: res.mode === "mock" ? "mock" : "resend",
      units: 1,
      costUsd: res.mode === "mock" ? 0 : 0.001,
    });
  }

  await sql(
    `UPDATE leads SET status = 'contacted', last_contact_at = now() WHERE id = $1`,
    [lead.id],
  );
  await sql(
    `INSERT INTO lead_events (lead_id, type, payload) VALUES ($1, $2, $3)`,
    [
      lead.id,
      channel === "sms" ? "sms_sent" : "email_sent",
      JSON.stringify({ body: copy.body.slice(0, 500) }),
    ],
  );

  if (channel === "email") await meterLegacy(client.id, "outreach_email", lead.id); // a text is charged per segment
  return { channel, mode: "sent", body: copy.body };
}

export async function callQueue(client: Client, limit = 10): Promise<Lead[]> {
  const { many } = bindTenant(client.id);
  // Audit H4: only leads with recorded consent, and only those currently inside
  // quiet hours for their own local time (fail-closed per recipient).
  const rows = await many<Lead>(
    `SELECT l.*
       FROM leads l
      WHERE l.client_id = $1
        AND l.phone <> ''
        AND l.dnc_at IS NULL
        AND l.consent_basis <> ''
        AND l.status IN ('new','qualified','contacted','replied')
        AND (SELECT count(*) FROM calls c WHERE c.lead_id = l.id) < 2
        -- The second attempt waits for another day; the queue is read every few minutes.
        AND NOT EXISTS (SELECT 1 FROM calls c WHERE c.lead_id = l.id AND c.created_at > now() - interval '20 hours')
      ORDER BY l.score DESC, l.created_at ASC
      LIMIT $2`,
    [client.id, limit * 3],
  );
  return rows.filter((l) => recipientQuietHoursOk(l, client)).slice(0, limit);
}

export async function startCall(
  client: Client,
  lead: Lead,
): Promise<{ callId: string; providerCallId: string; mode: string }> {
  const { one, sql } = bindTenant(client.id);
  assertContactConsent(lead);
  if (!recipientQuietHoursOk(lead, client)) throw new Error("outside quiet hours (8am–8pm recipient local time)");

  await guardLegacySpend(client);

  const result = await vapiStartCall(lead, client);
  const call = await one<{ id: string }>(
    `INSERT INTO calls (lead_id, provider_call_id, direction, outcome)
     VALUES ($1, $2, 'outbound', '')
     RETURNING id`,
    [lead.id, result.providerCallId],
  );
  await sql(
    `UPDATE leads SET status = 'contacted', last_contact_at = now() WHERE id = $1`,
    [lead.id],
  );
  await sql(
    `INSERT INTO lead_events (lead_id, type, payload) VALUES ($1, 'call_started', $2)`,
    [lead.id, JSON.stringify({ provider_call_id: result.providerCallId, mode: result.mode })],
  );
  // Cost and credits are recorded per minute when the call report arrives (handleCallReport).
  return { callId: call!.id, providerCallId: result.providerCallId, mode: result.mode };
}

export async function markDnc(leadId: string, clientId: string, reason: string): Promise<void> {
  const { sql } = bindTenant(clientId);
  // Scoped by client_id so one workspace can never DNC another's lead. The
  // UPDATE affects 0 rows for a foreign lead; skip the event in that case.
  const updated = await sql(
    `UPDATE leads SET dnc_at = now(), status = 'dnc', notes = notes || $3
      WHERE id = $1 AND client_id = $2`,
    [leadId, clientId, `\nDNC: ${reason}`],
  );
  if (!updated.rowCount) throw new Error("lead not found");
  await sql(
    `INSERT INTO lead_events (lead_id, type, payload) VALUES ($1, 'dnc', $2)`,
    [leadId, JSON.stringify({ reason })],
  );
}

/**
 * Audit H4: honour an inbound SMS opt-out (STOP). The webhook carries no tenant,
 * so match the number across all workspaces as system, then opt out each match
 * in its own workspace. Returns how many leads were opted out.
 */
export async function markDncByPhone(phone: string, reason: string): Promise<number> {
  const e164 = toE164(phone);
  if (!e164) return 0;
  const matches = await systemBind.many<{ id: string; client_id: string }>(
    `SELECT id, client_id FROM leads WHERE phone = $1 AND dnc_at IS NULL`,
    [e164],
  );
  for (const m of matches) {
    const { sql } = bindTenant(m.client_id);
    await sql(
      `UPDATE leads SET dnc_at = now(), status = 'dnc', notes = notes || $2
        WHERE id = $1 AND client_id = $3`,
      [m.id, `\nDNC: ${reason}`, m.client_id],
    );
    await sql(
      `INSERT INTO lead_events (lead_id, type, payload) VALUES ($1, 'dnc', $2)`,
      [m.id, JSON.stringify({ reason, source: "sms_opt_out" })],
    );
  }
  return matches.length;
}

export async function handleCallReport(payload: Record<string, any>): Promise<void> {
  const callData = payload.call || payload;
  const providerId = String(callData.id || payload.callId || "");
  if (!providerId) return;

  // The webhook arrives with no session; look the call up across tenants as
  // system, then do every write scoped to that call's own workspace.
  const call = await systemBind.one<{ id: string; lead_id: string; client_id: string }>(
    `SELECT c.id, c.lead_id, l.client_id
       FROM calls c
       JOIN leads l ON l.id = c.lead_id
      WHERE c.provider_call_id = $1`,
    [providerId],
  );
  if (!call) return;
  const { sql } = bindTenant(call.client_id);

  const artifact = payload.artifact || {};
  const analysis = payload.analysis || {};
  const transcript = String(artifact.transcript || payload.transcript || "");
  const summary = String(analysis.summary || payload.summary || "");
  const outcome = String(
    analysis.outcome ||
      analysis.structuredData?.outcome ||
      payload.outcome ||
      "",
  );

  let duration = Number(callData.durationSeconds || payload.durationSeconds || 0);
  const startedAt = callData.startedAt || payload.startedAt, endedAt = callData.endedAt || payload.endedAt;
  if (!duration && startedAt && endedAt) duration = (new Date(endedAt).getTime() - new Date(startedAt).getTime()) / 1000;
  duration = Number.isFinite(duration) ? Math.max(0, Math.round(duration)) : 0;

  let finalSummary = summary;
  let finalOutcome = outcome;
  if (!finalSummary && transcript) {
    const enriched = await ai.summarizeCall(transcript);
    finalSummary = enriched.summary;
    finalOutcome = finalOutcome || enriched.outcome;
  }

  // The provider's own figure when it sends one; it covers the model, voice and phone line.
  const reported = Number(payload.cost ?? callData.cost);
  const voiceCost = Math.round((reported > 0 ? reported : (duration / 60) * CALL_USD_PER_MINUTE) * 10000) / 10000;

  await sql(
    `UPDATE calls
        SET duration_s = $2, outcome = $3, summary = $4,
            recording_key = $5, transcript_key = $6, cost_usd = $7
      WHERE id = $1`,
    [
      call.id,
      duration,
      finalOutcome.slice(0, 40),
      finalSummary.slice(0, 4000),
      String(artifact.recordingUrl || ""),
      "",
      voiceCost,
    ],
  );

  const statusMap: Record<string, string> = {
    booked: "booked",
    callback: "contacted",
    not_interested: "lost",
    voicemail: "contacted",
    no_answer: "contacted",
  };
  if (finalOutcome && statusMap[finalOutcome]) {
    await sql(`UPDATE leads SET status = $2 WHERE id = $1`, [call.lead_id, statusMap[finalOutcome]]);
  }

  await sql(
    `INSERT INTO lead_events (lead_id, type, payload) VALUES ($1, 'call_completed', $2)`,
    [
      call.lead_id,
      JSON.stringify({ outcome: finalOutcome, duration_s: duration, summary: finalSummary.slice(0, 400) }),
    ],
  );

  const minutes = callMinutes(duration);
  if (!minutes) return;
  // Providers repeat webhooks. The charge has a key per call; the cost row is written by the first report only.
  await recordBillableSafe({ clientId: call.client_id, kind: "usage.call_minute", quantity: minutes, ref: call.id, idempotencyKey: `usage:call:${call.id}` });
  const first = await sql(`UPDATE calls SET reported_at = now() WHERE id = $1 AND reported_at IS NULL`, [call.id]);
  if (first.rowCount) {
    await recordCost({
      clientId: call.client_id,
      pipeline: "voice_call",
      provider: "vapi",
      units: minutes,
      costUsd: voiceCost,
      meta: { provider_call_id: providerId },
    });
  }
}

/** Next weekday slots at 10:00, 14:00 and 16:00, in the workspace's time zone. */
export function availableSlots(client: Pick<Client, "timezone">, count = 4, now = new Date()): Date[] {
  const slots: Date[] = [];
  for (let d = 1; d <= 10 && slots.length < count; d++) {
    for (const hour of [10, 14, 16]) {
      const slot = atLocalHour(now, client.timezone, d, hour);
      const { weekday } = localTime(slot, client.timezone);
      if (weekday === 0 || weekday === 6 || slots.length >= count) break;
      slots.push(slot);
    }
  }
  return slots;
}

/** How a slot is said out loud or texted: always in the workspace's time. */
const sayTime = (at: Date, tz: string) => at.toLocaleString("en-US", { dateStyle: "full", timeStyle: "short", timeZone: tz });

/** Checks DNC and TCPA quiet hours (8am–8pm in client timezone) before any SMS. */
async function canSendSms(lead: Lead, client: Client): Promise<{ ok: boolean; reason: string }> {
  if (lead.dnc_at) {
    return { ok: false, reason: "lead is on do-not-call" };
  }
  if (!quietHoursOk(client.timezone)) {
    return { ok: false, reason: "outside quiet hours (8am–8pm)" };
  }
  return { ok: true, reason: "" };
}

export async function handleToolCalls(payload: Record<string, any>) {
  const message = payload.message || payload;
  const callMeta = (message.call && message.call.metadata) || {};
  const leadId = callMeta.lead_id as string | undefined;
  const clientId = callMeta.client_id as string | undefined;

  const client = clientId
    ? await one<Client>(`SELECT * FROM clients WHERE id = $1`, [clientId])
    : null;
  const lead = leadId && clientId ? await getLead(leadId, clientId) : null;
  // Writes below (appointments/leads/lead_events) only run when lead && client,
  // which guarantees clientId; bind them to that tenant for RLS.
  const { sql } = bindTenant(clientId ?? "");

  const list = message.toolCallList || message.toolCalls || [];
  const results: { toolCallId: string; result: string }[] = [];

  for (const item of list) {
    const toolCallId = String(item.id || item.toolCallId || "");
    const fn = item.function || {};
    const name = String(fn.name || "");
    let args: Record<string, any> = {};
    try {
      args = typeof fn.arguments === "string" ? JSON.parse(fn.arguments) : fn.arguments || {};
    } catch {
      args = {};
    }

    let result = "OK";
    try {
      if (!lead || !client) {
        result = "I could not load the customer record.";
      } else if (name === "get_availability") {
        const slots = availableSlots(client, 4);
        result =
          slots.length === 0
            ? "No slots open in the next two weeks."
            : `Available: ${slots
                .map((s) => `${sayTime(s, client.timezone)} (slot_start ${s.toISOString()})`)
                .join("; ")}. Say the times as written; pass slot_start to book_slot.`;
      } else if (name === "book_slot") {
        const start = fromLocalInput(String(args.slot_start || ""), client.timezone);
        if (!start) throw new Error("invalid slot_start");
        const end = new Date(start.getTime() + 30 * 60_000);
        await sql(
          `INSERT INTO appointments (lead_id, type, slot_at, status, notes)
           VALUES ($1, $4, $2, 'booked', $3)`,
          [lead.id, start.toISOString(), String(args.notes || ""), packFor(client.industry).appointment],
        );
        await sql(`UPDATE leads SET status = 'booked' WHERE id = $1`, [lead.id]);
        await sql(
          `INSERT INTO lead_events (lead_id, type, payload) VALUES ($1, 'appointment_booked', $2)`,
          [lead.id, JSON.stringify({ slot_at: start.toISOString(), end: end.toISOString() })],
        );
        const confirm = `Booked for ${sayTime(start, client.timezone)}. You will get a text confirmation.`;
        if (lead.phone) {
          const smsCheck = await canSendSms(lead, client);
          if (smsCheck.ok) {
            await sendChargedSms(client.id, lead.phone, confirm);
            result = confirm;
          } else {
            result = `${confirm} Text confirmation not sent: ${smsCheck.reason}.`;
          }
        } else {
          result = confirm;
        }
      } else if (name === "send_sms_summary") {
        if (lead.phone) {
          const smsCheck = await canSendSms(lead, client);
          if (smsCheck.ok) {
            await sendChargedSms(client.id, lead.phone, String(args.message || ""));
            result = "Text sent.";
          } else {
            result = `Text not sent: ${smsCheck.reason}.`;
          }
        } else {
          result = "Text not sent: lead has no phone number.";
        }
      } else if (name === "transfer_to_human") {
        await sql(
          `INSERT INTO lead_events (lead_id, type, payload) VALUES ($1, 'escalation', $2)`,
          [lead.id, JSON.stringify({ reason: String(args.reason || "requested") })],
        );
        result = "Transferring to the agent now.";
      } else if (name === "mark_do_not_call") {
        await markDnc(lead.id, client.id, String(args.reason || "asked on call"));
        result = "Marked do not call.";
      } else {
        result = `Unknown tool ${name}`;
      }
    } catch (err) {
      result = `Tool error: ${String(err).slice(0, 200)}`;
    }

    results.push({ toolCallId, result });
  }

  return { results };
}
