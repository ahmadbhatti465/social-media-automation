import { assertConfigured, simulated } from "./providers";

const SID = process.env.TWILIO_ACCOUNT_SID || "";
const TOKEN = process.env.TWILIO_AUTH_TOKEN || "";
const FROM = process.env.TWILIO_PHONE_NUMBER || "";

const CONFIGURED = Boolean(SID && TOKEN && FROM);
export const TWILIO_MOCK = simulated(CONFIGURED);

export interface SmsResult {
  sid: string;
  mode: "mock" | "live";
}

export async function sendSms(to: string, body: string): Promise<SmsResult> {
  if (!to) throw new Error("no destination number");
  if (TWILIO_MOCK) {
    console.info(`[twilio:mock] -> ${to}: ${body.slice(0, 120)}`);
    return { sid: `mock-sms-${Math.random().toString(36).slice(2, 10)}`, mode: "mock" };
  }

  assertConfigured(CONFIGURED, "Text messages are");
  const form = new URLSearchParams({ To: to, From: FROM, Body: body });
  const res = await fetch(
    `https://api.twilio.com/2010-04-01/Accounts/${SID}/Messages.json`,
    {
      method: "POST",
      headers: {
        Authorization: `Basic ${Buffer.from(`${SID}:${TOKEN}`).toString("base64")}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: form,
    },
  );
  if (!res.ok) throw new Error(`Twilio SMS failed: ${res.status} ${await res.text()}`);
  const data = (await res.json()) as { sid: string };
  return { sid: data.sid, mode: "live" };
}

/**
 * TCPA quiet hours: 8am–8pm in the *recipient's* local timezone. Audit H4: this
 * now fails CLOSED — an empty or invalid timezone, or any formatting error,
 * returns false so we never risk calling/texting outside the legal window when
 * we cannot prove the local time.
 */
export function quietHoursOk(timezone: string, now = new Date()): boolean {
  if (!timezone || typeof timezone !== "string") return false;
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: timezone, // throws RangeError on an unknown zone → caught → false
      hour: "numeric",
      hour12: false,
    }).formatToParts(now);
    const raw = parts.find((p) => p.type === "hour")?.value ?? "";
    // hour12:false can emit "24" at midnight in some runtimes; normalise.
    const hour = Number(raw) % 24;
    if (!Number.isFinite(hour)) return false;
    return hour >= 8 && hour < 20;
  } catch {
    return false;
  }
}

/**
 * Best-effort recipient timezone from a North American (+1) area code, so quiet
 * hours follow the person we are contacting rather than the business. Returns ""
 * when it cannot be determined, which makes quietHoursOk fail closed unless the
 * caller supplies a trusted fallback.
 */
export function areaCodeTimezone(phone: string): string {
  const e164 = toE164(phone);
  const m = /^\+1(\d{3})/.exec(e164);
  if (!m) return ""; // non-NANP number: let the caller decide the fallback
  return NANP_TZ[m[1]] ?? "";
}

// Compact NANP area-code → IANA timezone map (best-effort; continental US plus
// AK/HI). Unlisted codes resolve to "" and fall back to the client timezone.
// Later groups win, so zone-specific codes override the eastern default.
const NANP_TZ: Record<string, string> = buildTzMap([
  ["America/Chicago", "312 773 872 224 847 630 331 708 815 779 217 618 309 314 636 816 573 417 515 319 563 641 712 402 308 316 620 785 405 539 918 210 726 512 737 361 830 956 940 682 817 214 469 972 713 281 832 409 936 979 430 903 806 325 504 985 225 318 337 346 615 629 901 731 414 262 608 920 715 534 612 651 763 952 320 507 218 913 205 251 256 334 659 479 501 870 228 601 769"],
  ["America/Denver", "303 720 970 719 505 575 801 385 435 406 208 307 915"],
  ["America/Phoenix", "602 480 623 520 928"],
  ["America/Los_Angeles", "213 323 310 424 562 626 661 747 818 209 279 559 805 820 858 619 760 442 650 408 669 415 628 510 341 925 707 831 916 530 951 909 714 949 657 702 725 775 206 253 360 425 564 509 971 503 458 541"],
  ["America/Anchorage", "907"],
  ["Pacific/Honolulu", "808"],
]);

function buildTzMap(groups: [string, string][]): Record<string, string> {
  const map: Record<string, string> = {};
  for (const [tz, codes] of groups) {
    for (const code of codes.split(/\s+/).filter(Boolean)) map[code] = tz;
  }
  return map;
}

/** True when an inbound SMS body is a TCPA/CTIA opt-out keyword. */
export function isStopKeyword(body: string): boolean {
  const w = (body || "").trim().toUpperCase().replace(/[^A-Z]/g, "");
  return ["STOP", "STOPALL", "UNSUBSCRIBE", "CANCEL", "END", "QUIT", "REVOKE", "OPTOUT"].includes(w);
}

export function toE164(raw: string): string {
  const digits = raw.replace(/[^\d+]/g, "");
  if (digits.startsWith("+")) return digits;
  if (digits.length === 10) return `+1${digits}`;
  if (digits.length === 11 && digits.startsWith("1")) return `+${digits}`;
  return digits;
}
