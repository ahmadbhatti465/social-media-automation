import { audit } from "./audit";
import { setSchedule } from "./automation/service";
import { APP_NAME } from "./brand";
import { sendEmail } from "./email";
import { daysIn, MIN_DAYS, monthSlots, shareOf, START_DELAY_DAYS } from "./goals/month";
import { enqueueAdvance } from "./goals/queue";
import { checkDestination } from "./links";
import { monthName, shift, thisMonth, type Month } from "./results";
import { teamEmails, workspaceLink } from "./team";
import { tMany, tOne, tSql, withTenant } from "./tenant";
import { localTime, zonedTime } from "./time";
import type { Client } from "./types";

export const PLAN_PLATFORMS: Record<string, string> = { linkedin: "LinkedIn", x: "X", instagram: "Instagram", meta: "Facebook" };
/** Next month is prepared this many days before it starts, which leaves time to check and approve. */
export const LEAD_DAYS = 7;
const MAX_FAILURES = 3;
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

export interface ContentPlan { posts_per_month: number; platforms: string[]; objective: string; audience: string; themes: string[]; destination: string; budget_usd: number; first_month: string }
type PlanClient = Pick<Client, "id" | "timezone" | "country" | "name">;

export const getPlan = (clientId: string) => tOne<ContentPlan>(clientId, `SELECT * , budget_usd::float AS budget_usd FROM content_plans WHERE client_id=$1`, [clientId]);

export interface PlanInput { posts: number; platforms: string[]; objective: string; audience: string; themes: string; destination: string; budget: number; startNow: boolean; auto: boolean }

export async function savePlan(client: PlanClient, userId: string, i: PlanInput, now = new Date()): Promise<void> {
  if (!Number.isInteger(i.posts) || i.posts < 1 || i.posts > 30) throw new Error("Choose from 1 to 30 posts a month.");
  const platforms = [...new Set(i.platforms)].filter((p) => Object.hasOwn(PLAN_PLATFORMS, p));
  if (!platforms.length) throw new Error("Pick at least one channel.");
  if (platforms.length > i.posts) throw new Error("There are more channels than posts. Add posts or remove a channel.");
  const objective = i.objective.trim();
  if (objective.length < 8 || objective.length > 1000) throw new Error("Describe the goal in a sentence or more.");
  const themes = [...new Set(i.themes.split("\n").map((t) => t.trim()).filter(Boolean))];
  if (themes.length > 12 || themes.some((t) => t.length > 120)) throw new Error("Use up to 12 subjects of 120 characters each.");
  if (!(i.budget >= 1 && i.budget <= 500)) throw new Error("Set the most to spend on AI from 1 to 500 US dollars.");
  const destination = checkDestination(i.destination);
  const cur = thisMonth(client.timezone, now), first = (i.startNow ? cur : shift(cur, 1)).key;
  await tSql(client.id,
    `INSERT INTO content_plans (client_id, posts_per_month, platforms, objective, audience, themes, destination, budget_usd, first_month, updated_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
     ON CONFLICT (client_id) DO UPDATE SET posts_per_month=$2, platforms=$3, objective=$4, audience=$5, themes=$6, destination=$7, budget_usd=$8,
       first_month=$9, updated_by=$10, updated_at=now()`,
    [client.id, i.posts, platforms, objective, i.audience.trim().slice(0, 300), themes, destination, i.budget, first, userId]);
  await setSchedule(client, userId, "plan", i.auto);
  await audit({ clientId: client.id, actor: { type: "user", id: userId }, action: "plan.save", meta: { posts: i.posts, platforms, auto: i.auto } });
}

export interface MonthGoal { id: string; plan_month: string; status: string; posts: number; pending: number }

/** The campaign made for each month, newest try first. */
export const monthGoals = (clientId: string) => tMany<MonthGoal>(clientId,
  `SELECT g.id, g.plan_month, g.status, count(p.id)::int AS posts, (count(p.id) FILTER (WHERE p.approval_status='pending'))::int AS pending
     FROM campaign_goals g LEFT JOIN campaign_posts p ON p.goal_id=g.id WHERE g.client_id=$1 AND g.plan_month <> ''
    GROUP BY g.id ORDER BY g.plan_month DESC, g.created_at DESC LIMIT 40`, [clientId]);

/** The month a button asked for: this one or the next, never a guess. */
export function planMonth(key: string, tz: string, now = new Date()): Month {
  const cur = thisMonth(tz, now), m = [cur, shift(cur, 1)].find((x) => x.key === key);
  if (!m) throw new Error("Only this month and the next one can be prepared.");
  return m;
}

/** What would be made for a month if it were prepared now, or why it can't be. Pure. */
export function monthShape(plan: Pick<ContentPlan, "posts_per_month">, month: Month, tz: string, now: Date): { posts: number; firstDay: number; days: number } | { why: string } {
  const cur = thisMonth(tz, now), all = daysIn(month.year, month.month);
  if (month.key < cur.key) return { why: "That month is over." };
  if (month.key > shift(cur, 1).key) return { why: "Only this month and the next one can be prepared." };
  const left = (Date.UTC(month.year, month.month - 1, 1) - Date.UTC(cur.year, cur.month - 1, localTime(now, tz).day)) / 864e5; // days until it starts
  const firstDay = Math.max(1, 1 + START_DELAY_DAYS - left);
  const days = all - firstDay + 1;
  if (days < MIN_DAYS) return { why: "Too little of this month is left." };
  return { posts: shareOf(plan.posts_per_month, days, all), firstDay, days };
}

/** Makes the campaign for one month. Safe to repeat: a month that has one is left alone. */
export async function prepareMonth(client: PlanClient, month: Month, now = new Date()): Promise<{ id: string; created: boolean }> {
  const plan = await getPlan(client.id);
  if (!plan) throw new Error("Make a monthly plan first.");
  const shape = monthShape(plan, month, client.timezone, now);
  if ("why" in shape) throw new Error(shape.why);
  const at = (day: number) => zonedTime({ year: month.year, month: month.month, day, hour: 0 }, client.timezone);
  const slots = monthSlots(shape.posts, shape.days, plan.platforms, plan.themes);
  const r = await withTenant(client.id, async (db) => {
    const auto = (await db.query<{ autopilot_mode: boolean }>(`SELECT autopilot_mode FROM workspace_settings WHERE client_id=$1`, [client.id])).rows[0]?.autopilot_mode;
    const made = (await db.query<{ id: string }>(
      `INSERT INTO campaign_goals (client_id, objective, audience, platforms, starts_at, ends_at, autopilot, cost_cap_usd, destination, plan_month, plan_json)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
       ON CONFLICT (client_id, plan_month) WHERE plan_month <> '' AND status <> 'FAILED' DO NOTHING RETURNING id`,
      [client.id, plan.objective, plan.audience, plan.platforms, at(shape.firstDay), at(daysIn(month.year, month.month) + 1), !!auto, plan.budget_usd, plan.destination, month.key, JSON.stringify({ slots })])).rows[0];
    if (made) return { id: made.id, created: true };
    const there = (await db.query<{ id: string }>(`SELECT id FROM campaign_goals WHERE client_id=$1 AND plan_month=$2 AND status <> 'FAILED'`, [client.id, month.key])).rows[0];
    if (!there) throw new Error("The month changed while it was being prepared. Please try again.");
    return { id: there.id, created: false };
  });
  if (r.created) await enqueueAdvance(client.id, r.id, { tag: "start" });
  return r;
}

/** The daily task: prepares what is due and says what it did. */
export async function prepareDue(client: PlanClient, now = new Date()): Promise<string> {
  const plan = await getPlan(client.id);
  if (!plan) return "No monthly plan yet.";
  const cur = thisMonth(client.timezone, now), next = shift(cur, 1);
  const toNext = daysIn(cur.year, cur.month) - localTime(now, client.timezone).day + 1;
  const goals = await monthGoals(client.id), notes: string[] = [];
  for (const m of [cur, ...(toNext <= LEAD_DAYS ? [next] : [])]) {
    if (m.key < plan.first_month) continue;
    const mine = goals.filter((g) => g.plan_month === m.key);
    // One that somebody turned down as a whole has posts. Writing it all again is for a person to decide.
    if (mine.some((g) => g.status !== "FAILED" || g.posts > 0)) continue;
    if (mine.length >= MAX_FAILURES) { notes.push(`${monthName(m, client)} failed ${MAX_FAILURES} times. Open the monthly plan to try again.`); continue; }
    if ("why" in monthShape(plan, m, client.timezone, now)) continue;
    if ((await prepareMonth(client, m, now)).created) notes.push(`Writing the posts for ${monthName(m, client)}.`);
  }
  return notes.join(" ") || "Nothing to prepare today.";
}

/** Openings of the last three months, so that nothing is said twice. */
export const recentHooks = async (clientId: string): Promise<string[]> => (await tMany<{ hook: string }>(clientId,
  `SELECT hook FROM campaign_posts WHERE client_id=$1 AND hook <> '' AND approval_status <> 'rejected' AND scheduled_at > now() - interval '90 days' ORDER BY scheduled_at DESC LIMIT 90`, [clientId])).map((r) => r.hook);

/** What brought most people in during the last three months. Empty until there is something to go on. */
export const bestHooks = (clientId: string) => tMany<{ platform: string; hook: string; visits: number; leads: number; engagements: number }>(clientId,
  `SELECT * FROM (SELECT p.platform, p.hook, coalesce(m.engagements,0)::int AS engagements,
          (SELECT count(*) FROM link_visits v JOIN tracked_links l ON l.id=v.link_id WHERE l.post_id=p.id)::int AS visits,
          (SELECT count(*) FROM leads d JOIN tracked_links l ON l.id=d.link_id WHERE l.post_id=p.id)::int AS leads
     FROM campaign_posts p LEFT JOIN LATERAL (SELECT engagements FROM post_metrics WHERE post_id=p.id ORDER BY id DESC LIMIT 1) m ON true
    WHERE p.client_id=$1 AND p.publish_status='published' AND p.scheduled_at > now() - interval '90 days') t
   WHERE leads + visits + engagements > 0 ORDER BY leads DESC, visits DESC, engagements DESC LIMIT 5`, [clientId]);

/** Nobody is watching when a month is prepared, so a failure has to be told. */
export async function tellMonthFailed(clientId: string, goalId: string, month: string, reason: string): Promise<void> {
  const to = await teamEmails(clientId);
  const c = await tOne<{ name: string }>(clientId, `SELECT name FROM clients WHERE id=$1`, [clientId]);
  if (!to.length || !c) return;
  const url = workspaceLink(clientId, `/command-center/${goalId}`);
  await sendEmail({
    to, subject: `${c.name}: the posts for ${month} could not be written`,
    text: `${reason}\n\nOpen it: ${url}`, html: `<p>${esc(reason)}</p><p><a href="${url}">Open it in ${APP_NAME}</a></p>`,
  });
}
