import { countryName } from "../locale";
import { asSystem } from "../ops/system";
import { withTenant } from "../tenant";
import type { Client, Lead } from "../types";
import { openNow, rulesFor } from "./countries";
import { areaCodeTimezone, parsePhone } from "./phone";

export type Channel = "call" | "sms" | "email";
export interface Consent { channel: Channel; how: "written" | "verbal" | "enquiry"; covers_ai: boolean; wording: string; source: string; given_at: Date; recorded_by: string }

export interface Facts {
  channel: Channel;
  now: Date;
  phone: string;
  email: string;
  /** The person said stop, on this channel or to everything. */
  optedOut: boolean;
  consents: Pick<Consent, "channel" | "how" | "covers_ai">[];
  home: Pick<Client, "country">;
  createdAt: Date;
  source: string;
  /** They are on the phone with us now and asked for this text. */
  onCall?: boolean;
}
export type Decision = { ok: true } | { ok: false; reason: string };

/** Ways a person reaches out to us, as opposed to a list we got from somewhere. */
const THEY_CONTACTED_US = /^(website|web_?form|form|landing_page|facebook|instagram|whatsapp|dm|messenger|inbound.*|missed_call|phone|walk_?in|chat|google|zillow|booking)$/i;
const RECENT_DAYS = 30;
const no = (reason: string): Decision => ({ ok: false, reason });

/** The one place that decides whether a person may be contacted. Pure. Anything unknown is a no. */
export function contactDecision(f: Facts): Decision {
  if (f.optedOut) return no("This person asked not to be contacted.");
  const has = (c: Channel) => f.consents.filter((x) => x.channel === c);

  if (f.channel === "email") {
    if (!f.email) return no("This lead has no email address.");
    if (has("email").length) return { ok: true };
    const recent = f.now.getTime() - f.createdAt.getTime() < RECENT_DAYS * 864e5;
    if (recent && THEY_CONTACTED_US.test(f.source)) return { ok: true }; // answering their own enquiry
    const country = parsePhone(f.phone, f.home.country)?.country ?? f.home.country;
    if (country === "US") return { ok: true }; // opt-out country: every email carries an unsubscribe link
    return no(`${countryName(country)} needs consent before marketing email. Record it on the lead first.`);
  }

  const p = parsePhone(f.phone, f.home.country);
  if (!p) return no("This lead has no valid phone number.");
  const rules = rulesFor(p.country);
  const what = f.channel === "call" ? "AI calls" : "Texts";
  if (!rules) return no(`${what} to ${countryName(p.country)} are switched off.`);

  if (f.channel === "call") {
    if (!has("call").some((c) => c.how === "written" && c.covers_ai)) return no("No written consent to automated or AI calls on record.");
  } else if (!has("sms").some((c) => c.how === "written") && !f.onCall) {
    return no("No written consent to texts on record.");
  }

  const zone = p.country === "US" ? areaCodeTimezone(p.e164) : "";
  if (!openNow(f.channel === "call" ? rules.calls : rules.texts, zone ? [zone] : rules.zones, f.now)) {
    return no("It is outside the permitted hours where this person is.");
  }
  return { ok: true };
}

type Person = Pick<Lead, "id" | "phone" | "email" | "dnc_at" | "source" | "created_at">;

export async function consentsOf(clientId: string, leadId: string): Promise<Consent[]> {
  return withTenant(clientId, async (db) => (await db.query<Consent>(
    `SELECT channel, how, covers_ai, wording, source, given_at, recorded_by FROM contact_consents WHERE client_id=$1 AND lead_id=$2 ORDER BY given_at DESC`, [clientId, leadId])).rows);
}

export async function mayContact(client: Pick<Client, "id" | "country">, lead: Person, channel: Channel, o: { onCall?: boolean; now?: Date } = {}): Promise<Decision> {
  const [consents, out] = await Promise.all([consentsOf(client.id, lead.id), hasOptedOut(client.id, channel === "email" ? "email" : "phone", channel === "email" ? lead.email : lead.phone)]);
  return contactDecision({
    channel, now: o.now ?? new Date(), phone: lead.phone, email: lead.email, optedOut: !!lead.dnc_at || out, consents,
    home: client, createdAt: new Date(lead.created_at), source: lead.source, onCall: o.onCall,
  });
}

/** Throws with a reason a person can act on. Every call, text and marketing email goes through here. */
export async function assertMayContact(client: Pick<Client, "id" | "country">, lead: Person, channel: Channel, o: { onCall?: boolean; now?: Date } = {}): Promise<void> {
  const d = await mayContact(client, lead, channel, o);
  if (!d.ok) throw Object.assign(new Error(d.reason), { retryable: false });
}

export interface ConsentInput { channels: Channel[]; how?: Consent["how"]; ai_calls?: boolean; wording: string; source?: string; at?: string }

export async function recordConsent(clientId: string, leadId: string, i: ConsentInput, by: string): Promise<void> {
  const channels = [...new Set(i.channels)].filter((c) => c === "call" || c === "sms" || c === "email");
  if (!channels.length) throw new Error("Choose what the person agreed to: calls, texts or email.");
  const how = i.how ?? "written";
  if (!["written", "verbal", "enquiry"].includes(how)) throw new Error("Say how the person agreed.");
  const wording = (i.wording ?? "").trim();
  if (wording.length < 10) throw new Error("Paste the words the person agreed to.");
  const at = i.at ? new Date(i.at) : new Date();
  if (Number.isNaN(at.getTime()) || at.getTime() > Date.now() + 864e5) throw new Error("The consent date is not valid.");
  await withTenant(clientId, async (db) => {
    if (!(await db.query(`SELECT 1 FROM leads WHERE id=$1 AND client_id=$2`, [leadId, clientId])).rowCount) throw new Error("lead not found");
    for (const c of channels) {
      await db.query(
        `INSERT INTO contact_consents (client_id, lead_id, channel, how, covers_ai, wording, source, given_at, recorded_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [clientId, leadId, c, how, c === "call" && !!i.ai_calls, wording.slice(0, 4000), (i.source ?? "").slice(0, 300), at, by.slice(0, 200)]);
    }
  });
}

const norm = (kind: "phone" | "email", address: string) => (kind === "email" ? address.trim().toLowerCase() : address.trim());

/** Permanent for this workspace, and tied to the address, so importing the person again does not undo it. */
export async function optOut(clientId: string, kind: "phone" | "email", address: string, reason: string): Promise<void> {
  const a = norm(kind, address);
  if (!a) return;
  await withTenant(clientId, (db) => db.query(
    `INSERT INTO contact_opt_outs (client_id, kind, address, reason) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING`, [clientId, kind, a, reason.slice(0, 300)]));
}

export async function hasOptedOut(clientId: string, kind: "phone" | "email", address: string): Promise<boolean> {
  const a = norm(kind, address);
  if (!a) return false;
  return !!(await withTenant(clientId, (db) => db.query(`SELECT 1 FROM contact_opt_outs WHERE client_id=$1 AND kind=$2 AND address=$3`, [clientId, kind, a]))).rowCount;
}

/** Whose number received this text. The webhook knows only the number, so the lookup is made as the system. */
export async function accountByNumber(number: string): Promise<{ client_id: string; auth_token_enc: string } | null> {
  return asSystem(async (db) => (await db.query<{ client_id: string; auth_token_enc: string }>(`SELECT client_id, auth_token_enc FROM phone_accounts WHERE phone_number=$1`, [number])).rows[0] ?? null);
}
