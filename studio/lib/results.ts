import { getBillingState } from "./billing/entitlements";
import { CALLS, priceText, pricesIn } from "./billing/prices";
import { LATEST_METRICS, OPENING } from "./goals/queries";
import { localeFor } from "./locale";
import { tMany, tOne } from "./tenant";
import { localTime, zonedTime } from "./time";
import type { Client } from "./types";

/** A calendar month on the workspace's own calendar. */
export interface Month { year: number; month: number; key: string }
const make = (year: number, month: number): Month => {
  const d = new Date(Date.UTC(year, month - 1, 1));
  const y = d.getUTCFullYear(), m = d.getUTCMonth() + 1;
  return { year: y, month: m, key: `${y}-${String(m).padStart(2, "0")}` };
};
export const thisMonth = (tz: string, now = new Date()): Month => { const l = localTime(now, tz); return make(l.year, l.month); };
export const shift = (m: Month, by: number): Month => make(m.year, m.month + by);
export const lastMonth = (tz: string, now = new Date()): Month => shift(thisMonth(tz, now), -1);
export function parseMonth(raw: string | undefined, tz: string, now = new Date()): Month {
  const m = /^(20\d{2})-(0[1-9]|1[0-2])$/.exec(raw ?? "");
  const current = thisMonth(tz, now);
  return m && `${m[1]}-${m[2]}` <= current.key ? make(+m[1], +m[2]) : current;
}
export const monthName = (m: Month, client: Pick<Client, "country">): string =>
  new Intl.DateTimeFormat(localeFor(client.country), { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(Date.UTC(m.year, m.month - 1, 1)));

export interface PostResult { id: string; goal_id: string; platform: string; hook: string; scheduled_at: Date; tracked: boolean; visits: number; leads: number; booked: number; impressions: number; engagements: number }
export interface MonthResults {
  month: Month; published: number; visits: number; leads: number; leadsFromPosts: number; bookings: number; won: number;
  posts: PostResult[]; best: { id: string; goal_id: string; hook: string; platform: string; why: string } | null;
  /** The plan as it is now. We do not know what was paid in a past month, so nothing here claims to. */
  plan: { name: string; cents: number; currency: string; /** Invoiced outside the app, so the price is not known here. */ invoiced?: boolean };
  costPerLead: string;
}

/** Leads first, then visits, then reactions: what the business gets out of a post, in that order. Pure. */
export function bestPost(posts: PostResult[]): MonthResults["best"] {
  const top = [...posts].sort((a, b) => b.leads - a.leads || b.visits - a.visits || b.engagements - a.engagements)[0];
  if (!top || !(top.leads || top.visits || top.engagements)) return null;
  const n = (v: number, one: string, many: string) => (v ? [`${v} ${v === 1 ? one : many}`] : []);
  const why = [...n(top.leads, "lead", "leads"), ...n(top.booked, "booking", "bookings"), ...n(top.visits, "visit", "visits"), ...n(top.engagements, "reaction", "reactions")].join(", ");
  return { id: top.id, goal_id: top.goal_id, hook: top.hook, platform: top.platform, why };
}

export async function monthResults(client: Client, month: Month): Promise<MonthResults> {
  const at = (m: Month) => zonedTime({ year: m.year, month: m.month, day: 1, hour: 0 }, client.timezone);
  const span = [client.id, at(month), at(shift(month, 1))];
  const BOOKED = `('booked','confirmed','showed','held')`;
  const [totals, posts, billing] = await Promise.all([
    tOne<Pick<MonthResults, "published" | "visits" | "leads" | "leadsFromPosts" | "bookings" | "won">>(client.id,
      `SELECT ((SELECT count(*) FROM campaign_posts WHERE client_id=$1 AND publish_status='published' AND scheduled_at >= $2 AND scheduled_at < $3)
             + (SELECT count(*) FROM content_items WHERE client_id=$1 AND status='published' AND updated_at >= $2 AND updated_at < $3))::int AS published,
              (SELECT count(*) FROM link_visits WHERE client_id=$1 AND visited_at >= $2 AND visited_at < $3)::int AS visits,
              (SELECT count(*) FROM leads WHERE client_id=$1 AND created_at >= $2 AND created_at < $3)::int AS leads,
              (SELECT count(*) FROM leads d JOIN tracked_links l ON l.id=d.link_id WHERE d.client_id=$1 AND l.post_id IS NOT NULL AND d.created_at >= $2 AND d.created_at < $3)::int AS "leadsFromPosts",
              (SELECT count(*) FROM appointments a JOIN leads d ON d.id=a.lead_id WHERE d.client_id=$1 AND a.status IN ${BOOKED} AND a.created_at >= $2 AND a.created_at < $3)::int AS bookings,
              (SELECT count(*) FROM leads WHERE client_id=$1 AND status='won' AND updated_at >= $2 AND updated_at < $3)::int AS won`, span),
    // Posts that went out in the month, and older ones that still brought someone in it.
    tMany<PostResult>(client.id,
      `SELECT p.id, p.goal_id, p.platform, ${OPENING} AS hook, p.scheduled_at, coalesce(m.impressions,0)::int impressions, coalesce(m.engagements,0)::int engagements, t.*
         FROM campaign_posts p
         LEFT JOIN LATERAL ${LATEST_METRICS} m ON true
         CROSS JOIN LATERAL (SELECT EXISTS (SELECT 1 FROM tracked_links l WHERE l.post_id=p.id) AS tracked,
           (SELECT count(*) FROM link_visits v JOIN tracked_links l ON l.id=v.link_id WHERE l.post_id=p.id AND v.visited_at >= $2 AND v.visited_at < $3)::int AS visits,
           (SELECT count(*) FROM leads d JOIN tracked_links l ON l.id=d.link_id WHERE l.post_id=p.id AND d.created_at >= $2 AND d.created_at < $3)::int AS leads,
           (SELECT count(DISTINCT d.id) FROM leads d JOIN tracked_links l ON l.id=d.link_id JOIN appointments a ON a.lead_id=d.id
             WHERE l.post_id=p.id AND a.status IN ${BOOKED} AND a.created_at >= $2 AND a.created_at < $3)::int AS booked) t
        WHERE p.client_id=$1 AND p.publish_status='published' AND ((p.scheduled_at >= $2 AND p.scheduled_at < $3) OR t.visits > 0 OR t.leads > 0)
        ORDER BY t.leads DESC, t.visits DESC, p.scheduled_at DESC LIMIT 200`, span),
    getBillingState(client.id),
  ]);
  const { currency, byCode } = await pricesIn(billing.currency || client.currency);
  const cents = (byCode.get(billing.plan.code)?.monthly_cents ?? 0) + (billing.callsAddon ? byCode.get(CALLS)?.monthly_cents ?? 0 : 0);
  const leads = totals?.leads ?? 0;
  return {
    month, published: 0, visits: 0, leadsFromPosts: 0, bookings: 0, won: 0, ...totals, leads, posts, best: bestPost(posts),
    plan: { name: billing.plan.name, cents, currency, invoiced: billing.plan.code === "managed" },
    costPerLead: cents && leads ? priceText(Math.round(cents / leads), currency, client.country) : "",
  };
}

export const planPrice = (r: Pick<MonthResults, "plan">, client: Pick<Client, "country">): string =>
  r.plan.cents ? `${r.plan.name}, ${priceText(r.plan.cents, r.plan.currency, client.country)} a month` : `${r.plan.name}, ${r.plan.invoiced ? "invoiced directly" : "no cost"}`;
