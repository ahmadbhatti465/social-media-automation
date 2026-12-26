import { one } from "../db";
import { sendEmail } from "../email";
import { isRtl } from "../locale";
import { sign, signatureOk } from "../secret";
import { tOne } from "../tenant";
import type { Client } from "../types";
import { emailFooter } from "./messages";
import { hasOptedOut, optOut } from "./gate";

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const base = () => (process.env.APP_URL || "http://localhost:3000").replace(/\/$/, "");

/** Who and which address, signed. No expiry: an old email must still be able to stop the next one. */
export function unsubscribeToken(clientId: string, email: string): string {
  const payload = Buffer.from(JSON.stringify([clientId, email.trim().toLowerCase()])).toString("base64url");
  return `${payload}.${sign(`unsubscribe.${payload}`)}`;
}

export function readUnsubscribeToken(token: string): { clientId: string; email: string } | null {
  const [payload, sig] = (token || "").split(".");
  if (!payload || !signatureOk(`unsubscribe.${payload}`, sig)) return null;
  try {
    const [clientId, email] = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as [string, string];
    return { clientId, email };
  } catch { return null; }
}

export async function unsubscribe(token: string): Promise<boolean> {
  const t = readUnsubscribeToken(token);
  if (!t || !(await one(`SELECT 1 FROM clients WHERE id=$1`, [t.clientId]))) return false;
  await optOut(t.clientId, "email", t.email, "unsubscribed");
  return true;
}

/**
 * Email from a workspace to someone outside it: in the business's name, answered
 * by its owner, with its postal address and a working unsubscribe link. Whether
 * the person may be emailed at all is decided before this (lib/comms/gate.ts).
 */
export async function emailContact(client: Client, to: string, subject: string, body: string): Promise<{ id: string; mode: "mock" | "live" }> {
  if (!client.postal_address.trim()) throw new Error("Add your business address under Settings > Calls, texts and email first. Marketing email must show it.");
  if (await hasOptedOut(client.id, "email", to)) throw new Error("This person unsubscribed.");
  const owner = await tOne<{ email: string }>(client.id, `SELECT u.email FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.client_id=$1 AND m.role='owner' ORDER BY m.created_at LIMIT 1`, [client.id]);
  const token = encodeURIComponent(unsubscribeToken(client.id, to));
  const link = `${base()}/unsubscribe?t=${token}`;
  const f = emailFooter(client.content_language);
  const from = [client.name, client.brokerage !== client.name ? client.brokerage : "", client.postal_address.replace(/\s*\n\s*/g, ", ")].filter(Boolean).join(" · ");
  const rtl = isRtl(client.content_language) ? ' dir="rtl"' : "";
  return sendEmail({
    to, subject,
    text: `${body}\n\n--\n${from}\n${f.why}\n${f.stop}: ${link}`,
    html: `<div${rtl}><p>${esc(body).replace(/\n/g, "<br/>")}</p><hr/><p style="font-size:12px;color:#666">${esc(from)}<br/>${esc(f.why)} <a href="${link}">${esc(f.stop)}</a></p></div>`,
    fromName: client.name,
    replyTo: owner?.email,
    headers: { "List-Unsubscribe": `<${base()}/api/unsubscribe?t=${token}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" },
  });
}
