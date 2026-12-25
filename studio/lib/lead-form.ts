import { z } from "zod";

import { recordLlm } from "./billing/events";
import { canRun } from "./billing/entitlements";
import { callsUnavailable, phoneAccount, textsUnavailable } from "./comms/accounts";
import { recordConsent, type Channel } from "./comms/gate";
import { sendEmail } from "./email";
import { ingestLead } from "./leads";
import { newCode } from "./links";
import { completeJson } from "./llm";
import { writeIn } from "./locale";
import { asSystem } from "./ops/system";
import { reportRecipients } from "./reports";
import { tOne, tSql } from "./tenant";
import type { Client } from "./types";

/** Every string a visitor sees. {business} becomes the workspace's name. Each consent text is saved word for word as proof. */
export const FORM_TEXTS = {
  title: "Contact {business}",
  intro: "Leave your details and we will get back to you.",
  name: "Your name",
  email: "Email",
  phone: "Phone, with country code",
  message: "How can we help?",
  sensitive: "Please leave out health, payment and other private details.",
  email_consent: "{business} may email me news and offers. I can unsubscribe at any time.",
  sms_consent: "{business} may text me about my enquiry and its offers. This is not a condition of buying anything. I can reply STOP at any time.",
  call_consent: "{business} may call me about my enquiry and its offers, including with an automated or AI voice. This is not a condition of buying anything, and I can say stop at any time.",
  privacy: "How {business} uses your details",
  send: "Send",
  thanks_title: "Thank you",
  thanks: "Your message has reached {business}.",
  need_contact: "Enter an email address or a phone number.",
  try_again: "That did not work. Check your details and try again.",
} as const;
export type FormTexts = Record<keyof typeof FORM_TEXTS, string>;
const KEYS = Object.keys(FORM_TEXTS) as (keyof FormTexts)[];

export interface LeadForm { client_id: string; slug: string; enabled: boolean; language: string; texts: Partial<FormTexts>; privacy_url: string }

export const fill = (text: string, business: string): string => text.replaceAll("{business}", business);
/** The form's texts, with the English one wherever something is missing. */
export const textsOf = (f: Pick<LeadForm, "texts">): FormTexts => Object.fromEntries(KEYS.map((k) => [k, f.texts?.[k]?.trim() || FORM_TEXTS[k]])) as FormTexts;

/** Takes a translation only where it kept the placeholder and is not absurdly long. Pure. */
export function cleanTexts(input: Record<string, unknown>): Partial<FormTexts> {
  const out: Partial<FormTexts> = {};
  for (const k of KEYS) {
    const v = typeof input[k] === "string" ? (input[k] as string).trim() : "";
    if (!v || v.length > 600) continue;
    if (k.endsWith("_consent") && !v.includes("{business}")) continue; // consent must name who it is given to
    out[k] = v;
  }
  return out;
}

export async function translateForm(client: Client): Promise<Partial<FormTexts>> {
  if (client.content_language === "en" || !(await canRun(client.id)).canRun) return {};
  const { value, usage } = await completeJson({
    system: `You translate a small web form. ${writeIn(client)} Keep the placeholder {business} exactly as it is. The three texts that end in _consent are legal consent: translate them completely and precisely, add nothing and leave nothing out. Keep the word STOP in capital Latin letters.`,
    instruction: `Translate every value. Return a JSON object with the same keys.`,
    data: FORM_TEXTS, schema: z.record(z.string()), maxTokens: 2500, mock: () => ({ ...FORM_TEXTS }),
  });
  await recordLlm(client.id, usage, "form translation");
  return cleanTexts(value);
}

const slugify = (s: string) => s.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40).replace(/-$/, "");

/** The workspace's enquiry page, made the first time it is needed. */
export async function ensureForm(client: Client): Promise<LeadForm> {
  const find = () => tOne<LeadForm>(client.id, `SELECT * FROM lead_forms WHERE client_id=$1`, [client.id]);
  const old = await find();
  if (old) return old;
  const texts = await translateForm(client).catch((e) => { console.warn("[form] not translated:", (e as Error).message); return {}; });
  await tSql(client.id, `INSERT INTO lead_forms (client_id, slug, language, texts) VALUES ($1,$2,$3,$4) ON CONFLICT (client_id) DO NOTHING`,
    [client.id, `${slugify(client.name) || "contact"}-${newCode(5)}`, client.content_language, JSON.stringify(texts)]);
  return (await find())!;
}

export async function saveForm(client: Client, i: { enabled: boolean; privacyUrl: string; texts: Record<string, unknown> }): Promise<void> {
  const privacy = i.privacyUrl.trim();
  if (privacy && !/^https:\/\/[^\s/]+\.[^\s]+$/i.test(privacy)) throw new Error("The privacy notice needs a full address that starts with https://");
  for (const k of ["email_consent", "sms_consent", "call_consent"]) if (typeof i.texts[k] === "string" && !(i.texts[k] as string).includes("{business}")) throw new Error("Each consent text must contain {business}, so people know who they agree to.");
  if (typeof i.texts.call_consent === "string" && i.texts.call_consent.trim().length < 20) throw new Error("The consent for calls is too short to prove anything.");
  await tSql(client.id, `UPDATE lead_forms SET enabled=$2, privacy_url=$3, texts=$4, language=$5, updated_at=now() WHERE client_id=$1`,
    [client.id, i.enabled, privacy.slice(0, 500), JSON.stringify(cleanTexts(i.texts)), client.content_language]);
}

export interface PublicForm { client: Client; form: LeadForm; texts: FormTexts; channels: Channel[] }

/** Looked up by a visitor, who has no workspace. A paused workspace's page is closed. */
export async function publicForm(slug: string): Promise<PublicForm | null> {
  if (!/^[a-z0-9-]{3,60}$/.test(slug)) return null;
  const row = await asSystem(async (db) => (await db.query<LeadForm>(`SELECT * FROM lead_forms WHERE slug=$1 AND enabled`, [slug])).rows[0]);
  if (!row) return null;
  const client = await tOne<Client>(row.client_id, `SELECT * FROM clients WHERE id=$1 AND status='active'`, [row.client_id]);
  if (!client) return null;
  // Ask only for what the business can use: nobody should agree to calls that cannot happen.
  const phone = !!(await phoneAccount(client.id).catch(() => null));
  const [sms, call] = phone ? [!(await textsUnavailable(client.id)), !(await callsUnavailable(client.id))] : [false, false];
  const texts = Object.fromEntries(Object.entries(textsOf(row)).map(([k, v]) => [k, fill(v, client.name)])) as FormTexts;
  return { client, form: row, texts, channels: ["email", ...(sms ? ["sms" as const] : []), ...(call ? ["call" as const] : [])] };
}

export interface Enquiry { name: string; email: string; phone: string; message: string; agreed: Channel[]; link: string; page: string }

/** Saves an enquiry with proof of exactly what the person ticked. Returns an error in their language, or "". */
export async function submitEnquiry(f: PublicForm, i: Enquiry): Promise<string> {
  const email = i.email.trim().slice(0, 254), phone = i.phone.trim().slice(0, 40);
  if (!email && !phone) return f.texts.need_contact;
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return f.texts.try_again;
  let lead;
  try {
    const r = await ingestLead(f.client, { source: "web_form", contact_name: i.name.trim().slice(0, 120), email, phone, notes: i.message.trim().slice(0, 2000), link: i.link || undefined }, "enquiry page");
    lead = r.lead;
    if (!r.created && i.message.trim()) {
      await tSql(f.client.id, `INSERT INTO lead_events (lead_id, type, payload) VALUES ($1,'enquiry',$2)`, [lead.id, JSON.stringify({ message: i.message.trim().slice(0, 2000) })]);
    }
    for (const c of f.channels) {
      // Only for an address they gave here: ticking "text me" without a phone number agrees to nothing.
      if (!i.agreed.includes(c) || !(c === "email" ? email : phone)) continue;
      await recordConsent(f.client.id, lead.id, { channels: [c], how: "written", ai_calls: c === "call", wording: f.texts[`${c}_consent`], source: i.page }, "the person, on the enquiry page");
    }
  } catch (e) {
    console.warn("[form] enquiry refused:", (e as Error).message);
    return f.texts.try_again;
  }
  // Told at once: how fast a business answers decides whether an enquiry becomes a customer.
  const to = await reportRecipients(f.client.id);
  if (to.length) {
    const url = `${(process.env.APP_URL || "http://localhost:3000").replace(/\/$/, "")}/leads/${lead.id}`;
    await sendEmail({ to, subject: `New enquiry for ${f.client.name}`, text: `Someone left their details on your enquiry page. Open it here: ${url}`, html: `<p>Someone left their details on your enquiry page.</p><p><a href="${url}">Open the enquiry</a></p>` })
      .catch((e) => console.error("[form] owner not notified:", (e as Error).message));
  }
  return "";
}
