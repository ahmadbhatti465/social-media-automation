import { audit } from "./audit";
import { APP_NAME } from "./brand";
import { sendEmail } from "./email";
import { approvePost, follow } from "./goals/review";
import { isRtl } from "./locale";
import { captureError } from "./ops/errors";
import { sign, signatureOk } from "./secret";
import { sMany, sOne, sSql, tMany, tOne, tSql } from "./tenant";
import { appUrl, teamEmails, workspaceLink } from "./team";
import { localTime } from "./time";
import { learnFromReason } from "./voice/lessons";

/**
 * A private page where a client approves one campaign's posts without signing in.
 * Opening it never changes anything, because mail scanners open every link.
 */

const DAYS = 14;
const DAY = 864e5;
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

export interface ApprovalLink {
  id: string; client_id: string; goal_id: string; name: string; email: string; created_by: string | null; created_at: Date; sent_at: Date;
  expires_at: Date; revoked_at: Date | null; finished_at: Date | null; reminders: number; alerted_at: Date | null; notify_at: Date | null;
}
export interface ReviewPost {
  id: string; platform: string; body: string; media_url: string; scheduled_at: Date; approval_status: string; publish_status: string;
  passed: boolean; change_note: string; change_requested_at: Date | null; change_done_at: Date | null;
}
export interface ReviewClient { id: string; name: string; timezone: string; country: string; content_language: string; status: string }

const token = (id: string) => `${id}.${sign(`approval-link.${id}`)}`;
export const approvalUrl = (id: string): string => `${appUrl()}/review/${token(id)}`;
function idOf(raw: string): string | null {
  const [id, sig, more] = raw.split(".");
  return more === undefined && /^[0-9a-f-]{36}$/.test(id ?? "") && signatureOk(`approval-link.${id}`, sig ?? "") ? id : null;
}

/** Waiting for the client: checked by us, and not waiting for a change we still owe them. */
export const isOpen = (p: Pick<ReviewPost, "approval_status" | "passed" | "change_requested_at" | "change_done_at">): boolean =>
  p.approval_status === "pending" && p.passed && (!p.change_requested_at || !!p.change_done_at);

const reviewPosts = (clientId: string, goalId: string) => tMany<ReviewPost>(clientId,
  `SELECT id, platform, body, media_url, scheduled_at, approval_status, publish_status, coalesce((critic_json->>'passed')::boolean, false) AS passed,
          change_note, change_requested_at, change_done_at
     FROM campaign_posts WHERE goal_id=$1 AND client_id=$2 ORDER BY scheduled_at, id`, [goalId, clientId]);

export const linksOf = (clientId: string, goalId: string) =>
  tMany<ApprovalLink>(clientId, `SELECT * FROM approval_links WHERE client_id=$1 AND goal_id=$2 AND revoked_at IS NULL ORDER BY created_at DESC`, [clientId, goalId]);

export interface Review { link: ApprovalLink; client: ReviewClient; posts: ReviewPost[] }

/** What the page shows. Null when the address is wrong, cancelled or too old; the page does not say which. */
export async function openReview(raw: string, now = new Date()): Promise<Review | null> {
  const id = idOf(raw);
  if (!id) return null;
  const link = await sOne<ApprovalLink>(`SELECT * FROM approval_links WHERE id=$1 AND revoked_at IS NULL AND expires_at > $2`, [id, now]);
  if (!link) return null;
  const client = await tOne<ReviewClient>(link.client_id, `SELECT id, name, timezone, country, content_language, status FROM clients WHERE id=$1`, [link.client_id]);
  if (!client || client.status !== "active") return null;
  // A post that failed our own check, or that was turned down before the client saw it, is not theirs to judge.
  const posts = (await reviewPosts(link.client_id, link.goal_id)).filter((p) => p.approval_status === "approved" || p.change_requested_at || isOpen(p));
  // Posts we changed for them come first, so they need not look for them among the ones they answered before.
  const first = (p: ReviewPost) => (p.change_done_at ? 0 : 1);
  return { link, client, posts: posts.filter((p) => p.approval_status !== "rejected").sort((a, b) => first(a) - first(b)) };
}

/** The note to paste into WhatsApp or a message. Nothing is sent from here. */
export const shareText = (clientName: string, open: number, id: string): string =>
  `Hi! ${open === 1 ? "A new post" : `${open} new posts`} for ${clientName} ${open === 1 ? "is" : "are"} ready. Please look and approve here, no sign-in needed: ${approvalUrl(id)}`;
export const whatsappUrl = (text: string): string => `https://wa.me/?text=${encodeURIComponent(text)}`;

async function mail(link: ApprovalLink, client: ReviewClient, open: number, reminder: boolean): Promise<void> {
  const url = approvalUrl(link.id);
  const what = open === 1 ? "1 post" : `${open} posts`;
  const [reply] = await teamEmails(client.id);
  await sendEmail({
    to: link.email, fromName: APP_NAME, replyTo: reply,
    subject: reminder ? `Reminder: ${what} for ${client.name} still ${open === 1 ? "needs" : "need"} your approval` : `${what} for ${client.name} ready for your approval`,
    text: `Hello${link.name ? ` ${link.name}` : ""},\n\n${what} for ${client.name} ${open === 1 ? "is" : "are"} ready. Nothing is published before you approve it.\n\nLook and approve here, no sign-in needed:\n${url}\n\nThis link is private to you. It works until ${link.expires_at.toISOString().slice(0, 10)}.`,
    html: `<div style="font-family:system-ui,-apple-system,Segoe UI,sans-serif;max-width:560px;margin:auto;color:#1c1917"><p>Hello${link.name ? ` ${esc(link.name)}` : ""},</p><p><b>${what}</b> for ${esc(client.name)} ${open === 1 ? "is" : "are"} ready. Nothing is published before you approve it.</p><p><a href="${esc(url)}" style="display:inline-block;padding:12px 20px;border-radius:8px;background:#1c1917;color:#fff;text-decoration:none">Look and approve</a></p><p style="color:#78716c;font-size:13px">No sign-in needed. This link is private to you, so please do not forward it. It works until ${link.expires_at.toISOString().slice(0, 10)}.</p></div>`,
  });
}

/** Creates the client's link, or sends the one they have again. Returns its id. */
export async function sendForApproval(clientId: string, userId: string, goalId: string, to: { name: string; email: string }, now = new Date()): Promise<{ id: string; open: number; emailed: boolean }> {
  const email = to.email.trim().toLowerCase(), name = to.name.trim().slice(0, 80);
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("Enter a valid email, or leave it empty to share the link yourself.");
  const client = await tOne<ReviewClient>(clientId, `SELECT id, name, timezone, country, content_language, status FROM clients WHERE id=$1`, [clientId]);
  if (!client) throw new Error("Workspace not found.");
  const goal = await tOne<{ status: string }>(clientId, `SELECT status FROM campaign_goals WHERE id=$1 AND client_id=$2`, [goalId, clientId]);
  if (!goal) throw new Error("Campaign not found.");
  const open = (await reviewPosts(clientId, goalId)).filter(isOpen).length;
  if (!open) throw new Error("No post is ready for the client. Fix the ones that failed a check or need a change first.");
  const expires = new Date(now.getTime() + DAYS * DAY);
  const again = await tOne<ApprovalLink>(clientId,
    `UPDATE approval_links SET name=$4, sent_at=$5, expires_at=$6, finished_at=NULL, reminders=0, alerted_at=NULL
      WHERE id = (SELECT id FROM approval_links WHERE client_id=$1 AND goal_id=$2 AND email=$3 AND revoked_at IS NULL ORDER BY created_at DESC LIMIT 1) RETURNING *`, [clientId, goalId, email, name, now, expires]);
  const link = again ?? (await tOne<ApprovalLink>(clientId,
    `INSERT INTO approval_links (client_id, goal_id, name, email, created_by, sent_at, expires_at) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`, [clientId, goalId, name, email, userId, now, expires]))!;
  await audit({ clientId, actor: { type: "user", id: userId }, action: again ? "approval_link.resend" : "approval_link.create", target: goalId, meta: { to: email || "shared by hand", posts: open } });
  if (email) await mail(link, client, open, false);
  return { id: link.id, open, emailed: !!email };
}

export async function cancelLink(clientId: string, userId: string, id: string): Promise<void> {
  const r = await tSql(clientId, `UPDATE approval_links SET revoked_at=now() WHERE id=$1 AND client_id=$2 AND revoked_at IS NULL`, [id, clientId]);
  if (r.rowCount) await audit({ clientId, actor: { type: "user", id: userId }, action: "approval_link.cancel", target: id });
}

const byline = (l: ApprovalLink) => l.name || l.email || "the client";
const record = (l: ApprovalLink, action: string, target: string, meta: Record<string, unknown> = {}) =>
  audit({ clientId: l.client_id, actor: { type: "system", id: `approval-link:${l.id}` }, action, target, meta: { by: byline(l), ...meta } });

/** After an answer: tell the team at once when everything is decided, or in ten minutes, in case more follows. */
async function settle(l: ApprovalLink, now: Date): Promise<void> {
  const open = (await reviewPosts(l.client_id, l.goal_id)).filter(isOpen).length;
  await tSql(l.client_id, `UPDATE approval_links SET notify_at = CASE WHEN $3 THEN $4::timestamptz ELSE coalesce(notify_at, $4::timestamptz + interval '10 minutes') END, finished_at = CASE WHEN $3 THEN $4::timestamptz END WHERE id=$1 AND client_id=$2`, [l.id, l.client_id, open === 0, now]);
}

export type Decision = { done: number; error: string };
const CLOSED: Decision = { done: 0, error: "This link no longer works. Please ask for a new one." };

/** Approves the posts named, and only those: what the client was not shown cannot be approved by them. */
export async function approveByLink(raw: string, seen: { id: string; version: string }[], now = new Date()): Promise<Decision> {
  const r = await openReview(raw, now);
  if (!r) return CLOSED;
  let done = 0, error = "";
  for (const s of seen.slice(0, 100)) {
    const p = r.posts.find((x) => x.id === s.id);
    if (!p) { error = "That post is no longer here. Please reload the page."; continue; }
    if (p.approval_status === "approved") { done++; continue; }
    if (!isOpen(p)) { error = "We are still working on one of these posts."; continue; }
    if (fingerprint(p) !== s.version) { error = "A post was changed while you were reading. Please look at it again."; continue; }
    try {
      await follow(await approvePost(r.client.id, null, p.id, `${byline(r.link)}, through their link`), r.client.id, r.link.goal_id);
      await record(r.link, "post.approved_by_client", p.id);
      done++;
    } catch (e) { await captureError(e, { source: "web", location: "approval link", clientId: r.client.id }); error = "That did not work. Please try again."; }
  }
  if (done) await settle(r.link, now);
  return { done, error };
}

/** Changes whenever what the client sees changes. */
export const fingerprint = (p: Pick<ReviewPost, "id" | "body" | "media_url">): string => sign(`seen.${p.id}.${p.media_url}.${p.body}`).slice(0, 16);

export async function askForChange(raw: string, postId: string, note: string, now = new Date()): Promise<Decision> {
  const text = note.trim().slice(0, 600);
  if (text.length < 4) return { done: 0, error: "Please say what should be different." };
  const r = await openReview(raw, now);
  if (!r) return CLOSED;
  const p = r.posts.find((x) => x.id === postId);
  if (!p) return { done: 0, error: "That post is no longer here. Please reload the page." };
  const saved = await tSql(r.client.id,
    `UPDATE campaign_posts SET change_note=$3, change_requested_at=$4, change_done_at=NULL, updated_at=now() WHERE id=$1 AND client_id=$2 AND approval_status='pending'`, [postId, r.client.id, text, now]);
  if (!saved.rowCount) return { done: 0, error: "This post is already approved. Please contact us to change it." };
  await learnFromReason(r.client.id, text, postId).catch((e) => captureError(e, { source: "web", location: "approval link lesson", clientId: r.client.id }));
  await record(r.link, "post.change_requested_by_client", postId);
  await settle(r.link, now);
  return { done: 1, error: "" };
}

const daytime = (tz: string, now: Date) => { try { const h = localTime(now, tz).hour; return h >= 9 && h < 18; } catch { return true; } };

/** Reminders to clients, and news for the team. Run from the worker. */
export async function sweepApprovalLinks(now = new Date()): Promise<{ reminded: number; told: number }> {
  const out = { reminded: 0, told: 0 };
  const due = await sMany<ApprovalLink & { goal: string; client: ReviewClient }>(
    `SELECT l.*, g.objective AS goal, to_jsonb(c) AS client FROM approval_links l JOIN clients c ON c.id=l.client_id JOIN campaign_goals g ON g.id=l.goal_id
      WHERE l.revoked_at IS NULL AND c.status='active' AND (l.notify_at <= $1 OR (l.finished_at IS NULL AND l.expires_at > $1 AND l.alerted_at IS NULL AND l.sent_at < $2)) LIMIT 500`, [now, new Date(now.getTime() - 2 * DAY)]);
  for (const l of due) {
    try {
      const posts = await reviewPosts(l.client_id, l.goal_id);
      const open = posts.filter(isOpen).length, asked = posts.filter((p) => p.approval_status === "pending" && p.change_requested_at && !p.change_done_at);
      if (l.notify_at && l.notify_at <= now) {
        // Cleared first: a mail that fails is better than the same mail every minute.
        if (!(await sSql(`UPDATE approval_links SET notify_at=NULL WHERE id=$1 AND notify_at=$2`, [l.id, l.notify_at])).rowCount) continue;
        const approved = posts.filter((p) => p.approval_status === "approved").length;
        await tellTeam(l, `${l.client.name}: ${approved} approved${asked.length ? `, ${asked.length} to change` : ""}${open ? `, ${open} still open` : ""}`,
          asked.length ? `${byline(l)} asked for changes:\n\n${asked.map((p) => `- ${p.body.split("\n")[0].slice(0, 80)}\n  "${p.change_note}"`).join("\n")}` : `${byline(l)} has approved ${approved} of ${posts.filter((p) => p.approval_status !== "rejected").length} posts.`);
        out.told++;
        continue;
      }
      if (!open) { await sSql(`UPDATE approval_links SET finished_at=$2 WHERE id=$1 AND finished_at IS NULL`, [l.id, now]); continue; }
      if (!daytime(l.client.timezone, now)) continue;
      const days = (now.getTime() - l.sent_at.getTime()) / DAY;
      if (l.email && l.reminders < 2 && days >= 2 * (l.reminders + 1)) {
        if (!(await sSql(`UPDATE approval_links SET reminders=reminders+1 WHERE id=$1 AND reminders=$2`, [l.id, l.reminders])).rowCount) continue;
        await mail(l, l.client, open, true);
        out.reminded++;
      } else if (days >= (l.email ? 6 : 3)) {
        if (!(await sSql(`UPDATE approval_links SET alerted_at=$2 WHERE id=$1 AND alerted_at IS NULL`, [l.id, now])).rowCount) continue;
        await tellTeam(l, `${l.client.name} has not answered`, `${open} ${open === 1 ? "post is" : "posts are"} still waiting for ${byline(l)}, ${Math.floor(days)} days after you sent the link.${l.email ? " Two reminders were sent." : ""} It may be time to call.`);
        out.told++;
      }
    } catch (e) { await captureError(e, { source: "scheduler", location: "approval links", clientId: l.client_id }); }
  }
  return out;
}

async function tellTeam(l: ApprovalLink & { goal: string }, subject: string, text: string): Promise<void> {
  const to = await teamEmails(l.client_id);
  if (!to.length) return;
  const url = workspaceLink(l.client_id, `/command-center/${l.goal_id}`);
  await sendEmail({ to, subject, text: `${text}\n\nCampaign: ${l.goal}\n${url}`, html: `<div style="font-family:system-ui,sans-serif;max-width:560px"><p style="white-space:pre-wrap">${esc(text)}</p><p>Campaign: ${esc(l.goal)}</p><p><a href="${esc(url)}">Open the campaign</a></p></div>` });
}

/** Drafts are ready. Someone has to look, and until now nobody was told. */
export async function draftsReady(clientId: string, goalId: string): Promise<void> {
  const g = await tOne<{ objective: string; name: string; n: number; bad: number; managed: boolean }>(clientId,
    `SELECT g.objective, c.name, c.managed, count(p.*)::int AS n, count(p.*) FILTER (WHERE NOT coalesce((p.critic_json->>'passed')::boolean, false))::int AS bad
       FROM campaign_goals g JOIN clients c ON c.id=g.client_id LEFT JOIN campaign_posts p ON p.goal_id=g.id AND p.approval_status='pending' WHERE g.id=$1 AND g.client_id=$2 GROUP BY g.id, c.id`, [goalId, clientId]);
  const to = await teamEmails(clientId);
  if (!g?.n || !to.length) return;
  const url = workspaceLink(clientId, `/command-center/${goalId}`);
  const what = `${g.n} ${g.n === 1 ? "post" : "posts"} for ${g.name}`;
  const next = g.managed ? "Check them, then send them to the client for approval." : "Nothing is published before you approve it.";
  const text = `${what} ${g.n === 1 ? "is" : "are"} ready to check.${g.bad ? ` ${g.bad} did not pass a check and ${g.bad === 1 ? "needs" : "need"} an edit.` : ""} ${next}`;
  await sendEmail({ to, subject: `${what} ready to check`, text: `${text}\n\nCampaign: ${g.objective}\n${url}`, html: `<div style="font-family:system-ui,sans-serif;max-width:560px"><p>${esc(text)}</p><p>Campaign: ${esc(g.objective)}</p><p><a href="${esc(url)}">Look at the posts</a></p></div>` });
}

export const textDirection = (c: Pick<ReviewClient, "content_language">): "rtl" | "ltr" => (isRtl(c.content_language) ? "rtl" : "ltr");
