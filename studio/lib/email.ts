const KEY = process.env.RESEND_API_KEY || "";
const FROM = process.env.RESEND_FROM || "assistant@example.com";

export const EMAIL_MOCK = process.env.MOCK_MODE === "true" || !KEY;

export interface EmailInput {
  to: string | string[];
  subject: string;
  html: string;
  text?: string;
  /** Shown as the sender; the address stays ours so the mail passes the domain checks. */
  fromName?: string;
  replyTo?: string;
  headers?: Record<string, string>;
}

export async function sendEmail(input: EmailInput): Promise<{ id: string; mode: "mock" | "live" }> {
  const to = Array.isArray(input.to) ? input.to : [input.to];
  if (EMAIL_MOCK) {
    console.info(`[email:mock] to=${to.join(",")} subject="${input.subject}"`);
    return { id: `mock-email-${Math.random().toString(36).slice(2, 10)}`, mode: "mock" };
  }

  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from: input.fromName ? `"${input.fromName.replace(/["\\\r\n<>]/g, " ").trim()}" <${/<([^>]+)>/.exec(FROM)?.[1] ?? FROM}>` : FROM,
      to,
      subject: input.subject,
      html: input.html,
      text: input.text,
      reply_to: input.replyTo,
      headers: input.headers,
    }),
  });
  if (!res.ok) throw new Error(`Resend failed: ${res.status} ${await res.text()}`);
  const data = (await res.json()) as { id: string };
  return { id: data.id, mode: "live" };
}
