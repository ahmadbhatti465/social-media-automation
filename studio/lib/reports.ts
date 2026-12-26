import { sendEmail } from "./email";
import { APP_NAME } from "./brand";
import { duration, usd } from "./format";
import { packFor, workspaceLabel } from "./industries";
import { localeFor } from "./locale";
import { weeklyReport } from "./queries";
import { monthName, monthResults, planPrice, type Month, type MonthResults } from "./results";
import { teamEmails, workspaceLink } from "./team";
import { tMany } from "./tenant";
import type { Client, WeeklyReport } from "./types";

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

export function weeklyEmailHtml(client: Client, r: WeeklyReport): string {
  const sources = r.leads_by_source
    .map((s) => `${esc(s.source).replace(/_/g, " ")} ${s.count}`)
    .join(" · ");

  return `<div style="font-family:system-ui,-apple-system,Segoe UI,sans-serif;max-width:600px;margin:auto;color:#1c1917">
  <h2 style="margin-bottom:4px">Your week at a glance</h2>
  <p style="color:#78716c;margin-top:0">${esc(client.name)} · ${new Date().toLocaleDateString(localeFor(client.country), { dateStyle: "long", timeZone: client.timezone })}</p>

  <table style="width:100%;border-collapse:collapse;margin:20px 0">
    <tr><td style="padding:10px 0;border-bottom:1px solid #e7e5e4"><b>New leads</b></td>
        <td style="text-align:right;padding:10px 0;border-bottom:1px solid #e7e5e4">${r.leads_total}</td></tr>
    <tr><td style="padding:10px 0;border-bottom:1px solid #e7e5e4;color:#57534e">by source</td>
        <td style="text-align:right;padding:10px 0;border-bottom:1px solid #e7e5e4;color:#57534e">${sources || "—"}</td></tr>
    <tr><td style="padding:10px 0;border-bottom:1px solid #e7e5e4"><b>Median time to first contact</b></td>
        <td style="text-align:right;padding:10px 0;border-bottom:1px solid #e7e5e4">${r.median_first_contact_s !== null ? duration(r.median_first_contact_s) : "—"}</td></tr>
    <tr><td style="padding:10px 0;border-bottom:1px solid #e7e5e4"><b>Appointments booked</b></td>
        <td style="text-align:right;padding:10px 0;border-bottom:1px solid #e7e5e4">${r.appointments_booked}</td></tr>
    ${packFor(client.industry).hasListings ? `<tr><td style="padding:10px 0;border-bottom:1px solid #e7e5e4"><b>Listings launched</b></td>
        <td style="text-align:right;padding:10px 0;border-bottom:1px solid #e7e5e4">${r.listings_launched}</td></tr>` : ""}
    <tr><td style="padding:10px 0;border-bottom:1px solid #e7e5e4"><b>Assets published</b></td>
        <td style="text-align:right;padding:10px 0;border-bottom:1px solid #e7e5e4">${r.assets_published}</td></tr>
    <tr><td style="padding:10px 0;border-bottom:1px solid #e7e5e4"><b>Calls</b></td>
        <td style="text-align:right;padding:10px 0;border-bottom:1px solid #e7e5e4">${r.calls_total} (${r.calls_booked} booked)</td></tr>
    <tr><td style="padding:10px 0;border-bottom:1px solid #e7e5e4"><b>Platform cost</b></td>
        <td style="text-align:right;padding:10px 0;border-bottom:1px solid #e7e5e4">${usd(r.cost_usd, client)}</td></tr>
  </table>

  <h3 style="margin-bottom:6px">This month</h3>
  <p style="margin-top:0">${r.month_leads} leads → ${r.month_appointments} appointments → ${r.month_won} won</p>

  <p style="color:#a8a29e;font-size:12px;margin-top:28px">
    Sent by ${APP_NAME} to the owners of ${esc(workspaceLabel(client))}.
  </p>
</div>`;
}

const row = (label: string, value: string) =>
  `<tr><td style="padding:10px 0;border-bottom:1px solid #e7e5e4"><b>${esc(label)}</b></td><td style="text-align:right;padding:10px 0;border-bottom:1px solid #e7e5e4">${esc(value)}</td></tr>`;

export function monthlyEmailHtml(client: Client, r: MonthResults): string {
  const url = workspaceLink(client.id, `/results?month=${r.month.key}`);
  return `<div style="font-family:system-ui,-apple-system,Segoe UI,sans-serif;max-width:600px;margin:auto;color:#1c1917">
  <h2 style="margin-bottom:4px">${esc(monthName(r.month, client))}</h2>
  <p style="color:#78716c;margin-top:0">${esc(client.name)}</p>
  <table style="width:100%;border-collapse:collapse;margin:20px 0">
    ${row("Posts published", String(r.published))}
    ${row("Visits from your links", String(r.visits))}
    ${row("New leads", String(r.leads))}
    ${row("Leads that came from a post", String(r.leadsFromPosts))}
    ${row("Appointments booked", String(r.bookings))}
    ${row("Your plan now", planPrice(r, client))}
    ${r.costPerLead ? row("Plan price for each new lead", r.costPerLead) : ""}
  </table>
  ${r.best ? `<h3 style="margin-bottom:6px">Your best post</h3><p style="margin-top:0">${esc(r.best.hook)}</p><p style="color:#57534e">${esc(r.best.why)}</p>` : ""}
  <p><a href="${esc(url)}">See every post</a></p>
  <p style="color:#a8a29e;font-size:12px;margin-top:28px">Sent by ${APP_NAME} to the owners of ${esc(workspaceLabel(client))}.</p>
</div>`;
}

export async function sendMonthlyReport(client: Client, to: string[], month: Month): Promise<MonthResults> {
  const r = await monthResults(client, month);
  await sendEmail({
    to, subject: `${client.name}: results for ${monthName(month, client)}`, html: monthlyEmailHtml(client, r),
    text: `${r.leads} new leads, ${r.leadsFromPosts} of them from posts. ${r.bookings} appointments. ${r.published} posts published.`,
  });
  return r;
}

/** A workspace's report goes to its own owners, or to the team running it until the client has joined. */
export async function reportRecipients(clientId: string): Promise<string[]> {
  const owners = await tMany<{ email: string }>(clientId, `SELECT u.email FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.client_id=$1 AND m.role IN ('owner','client') ORDER BY m.created_at`, [clientId]);
  return owners.length ? owners.map((u) => u.email) : teamEmails(clientId);
}

export async function sendWeeklyReport(
  client: Client,
  to: string[],
): Promise<WeeklyReport> {
  const report = await weeklyReport(client.id);
  await sendEmail({
    to,
    subject: `${client.name}: your week at a glance`,
    html: weeklyEmailHtml(client, report),
    text: `${report.leads_total} leads, ${report.appointments_booked} appointments, ${report.assets_published} assets published.`,
  });
  return report;
}
