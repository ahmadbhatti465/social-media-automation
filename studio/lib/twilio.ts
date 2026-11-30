const SID = process.env.TWILIO_ACCOUNT_SID || "";
const TOKEN = process.env.TWILIO_AUTH_TOKEN || "";
const FROM = process.env.TWILIO_PHONE_NUMBER || "";

export const TWILIO_MOCK =
  process.env.MOCK_MODE === "true" || !SID || !TOKEN || !FROM;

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

/** TCPA quiet hours: 8am–8pm in the client's local timezone. */
export function quietHoursOk(timezone: string, now = new Date()): boolean {
  try {
    const hour = Number(
      new Intl.DateTimeFormat("en-US", {
        timeZone: timezone,
        hour: "numeric",
        hour12: false,
      }).format(now),
    );
    return hour >= 8 && hour < 20;
  } catch {
    return true;
  }
}

export function toE164(raw: string): string {
  const digits = raw.replace(/[^\d+]/g, "");
  if (digits.startsWith("+")) return digits;
  if (digits.length === 10) return `+1${digits}`;
  if (digits.length === 11 && digits.startsWith("1")) return `+${digits}`;
  return digits;
}
