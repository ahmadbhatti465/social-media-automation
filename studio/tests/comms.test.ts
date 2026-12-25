import assert from "node:assert/strict";
import test, { afterEach } from "node:test";

import { openNow, RULES } from "../lib/comms/countries";
import { contactDecision, type Facts } from "../lib/comms/gate";
import { CALL_LANGUAGES, finishText } from "../lib/comms/messages";
import { areaCodeTimezone, isStopKeyword, parsePhone, toE164 } from "../lib/comms/phone";

process.env.MOCK_MODE = "true";
afterEach(() => { delete process.env.COMMS_APPROVED_COUNTRIES; });

const NOON_CHICAGO = new Date("2026-06-15T17:00:00Z"); // a Monday
const agreed: Facts["consents"] = [{ channel: "call", how: "written", covers_ai: true }, { channel: "sms", how: "written", covers_ai: false }];
const facts = (f: Partial<Facts> = {}): Facts => ({
  channel: "call", now: NOON_CHICAGO, phone: "+13125550142", email: "pat@x.test", optedOut: false, consents: agreed,
  home: { country: "US" }, createdAt: new Date("2026-06-14T00:00:00Z"), source: "csv_import", ...f,
});
const why = (f: Partial<Facts>) => { const d = contactDecision(facts(f)); return d.ok ? "" : d.reason; };

test("phone numbers from anywhere, read from the business's country", () => {
  for (const n of ["(512) 555-0142", "512.555.0142", "1 512 555 0142", "+1 (512) 555-0142"]) assert.equal(toE164(n), "+15125550142");
  assert.equal(toE164("020 7946 0958", "GB"), "+442079460958");
  assert.equal(toE164("050 123 4567", "AE"), "+971501234567");
  assert.equal(parsePhone("+971501234567", "US")!.country, "AE", "the number decides, not the business");
  for (const bad of ["", "  ", "12345", "call me", "+1999"]) assert.equal(toE164(bad), "");
});

test("a call needs an open country, written consent to AI calls, and the right hour", () => {
  assert.equal(why({}), "");
  assert.match(why({ consents: [] }), /consent/);
  assert.match(why({ consents: [{ channel: "call", how: "written", covers_ai: false }] }), /automated or AI/);
  assert.match(why({ consents: [{ channel: "call", how: "verbal", covers_ai: true }] }), /written consent/);
  assert.match(why({ consents: [agreed[1]] }), /written consent/, "agreeing to texts is not agreeing to calls");
  assert.match(why({ optedOut: true }), /asked not to be contacted/);
  assert.match(why({ phone: "+971501234567" }), /United Arab Emirates are switched off/);
  assert.match(why({ phone: "+447700900123" }), /no valid phone/);
  assert.match(why({ now: new Date("2026-06-15T02:00:00Z") }), /permitted hours/);
  assert.match(why({ now: new Date("2026-06-14T17:00:00Z") }), /permitted hours/, "not on a Sunday");
});

test("countries with written rules stay off until they are switched on", () => {
  const uk = { phone: "+442079460958", now: new Date("2026-06-15T11:00:00Z") };
  assert.match(why(uk), /United Kingdom are switched off/);
  process.env.COMMS_APPROVED_COUNTRIES = "US, gb, ZZ, AE";
  assert.equal(why(uk), "");
  assert.match(why({ phone: "+971501234567" }), /switched off/, "a country without rules cannot be switched on");
});

test("the hour is the one where the person is, and unknown means every zone of the country", () => {
  const at = (iso: string, phone: string) => why({ phone, now: new Date(iso) }) === "";
  assert.equal(areaCodeTimezone("+12135550142"), "America/Los_Angeles");
  assert.equal(at("2026-06-15T13:30:00Z", "+12135550142"), false, "6:30 in Los Angeles");
  assert.equal(at("2026-06-15T13:30:00Z", "+12125550142"), true, "9:30 in New York");
  // 850 (Florida) spans two zones, so it is not listed: both coasts must be open.
  assert.equal(areaCodeTimezone("+18505550142"), "");
  assert.equal(at("2026-06-15T13:30:00Z", "+18505550142"), false);
  assert.equal(at("2026-06-15T17:00:00Z", "+18505550142"), true);
  assert.equal(openNow(RULES.US.calls, ["Not/AZone"], NOON_CHICAGO), false);
  assert.equal(openNow(RULES.US.calls, [], NOON_CHICAGO), false);
});

test("texts: written consent, or the person is on the phone and asked", () => {
  const sms = { channel: "sms" as const };
  assert.equal(why(sms), "");
  assert.match(why({ ...sms, consents: [agreed[0]] }), /consent to texts/);
  assert.equal(why({ ...sms, consents: [], onCall: true }), "");
  assert.match(why({ ...sms, onCall: true, optedOut: true }), /asked not/);
  assert.match(why({ ...sms, onCall: true, consents: [], phone: "+971501234567" }), /switched off/);
});

test("email: consent, a fresh enquiry, or an opt-out country", () => {
  const email = { channel: "email" as const, consents: [] };
  assert.equal(why(email), "");
  const uk = { ...email, home: { country: "GB" }, phone: "" };
  assert.match(why(uk), /United Kingdom needs consent/);
  assert.equal(why({ ...uk, source: "website" }), "", "answering an enquiry");
  assert.match(why({ ...uk, source: "website", createdAt: new Date("2026-01-01") }), /needs consent/, "an old enquiry is marketing");
  assert.equal(why({ ...uk, consents: [{ channel: "email", how: "written", covers_ai: false }] }), "");
  assert.match(why({ ...email, email: "" }), /no email/);
  assert.match(why({ ...email, phone: "+442079460958" }), /United Kingdom/, "a UK person, whatever the business's country");
});

test("stop words in the languages people answer in", () => {
  for (const w of ["STOP", "stop", " Stop. ", "UNSUBSCRIBE", "Opt out", "Arrêt", "baja", "إلغاء", "توقف", "停止"]) assert.equal(isStopKeyword(w), true, w);
  for (const w of ["hello", "stop by later", "please continue", "", "👍"]) assert.equal(isStopKeyword(w), false, w);
});

test("texts always name the sender and how to stop; calls always open with the disclosure", () => {
  const c = { name: "Rosa's", brokerage: "", content_language: "es" };
  assert.equal(finishText("Hola Ana", c), "Rosa's: Hola Ana Responda STOP para no recibir más mensajes.");
  assert.equal(finishText("Rosa's here. Reply STOP to end.", c), "Rosa's here. Reply STOP to end.");
  const says: Record<string, RegExp[]> = { en: [/AI assistant/, /recorded/], es: [/inteligencia artificial/, /se graba/], fr: [/intelligence artificielle/, /enregistré/] };
  for (const [code, l] of Object.entries(CALL_LANGUAGES)) for (const r of says[code]) assert.match(l.opening("Rosa's"), r, code);
});
