import crypto from "node:crypto";

import type { PoolClient } from "pg";

import { OPENING } from "./goals/queries";
import { asSystem } from "./ops/system";
import { rateLimit } from "./rate-limit";
import { sign } from "./secret";
import { tMany, tOne } from "./tenant";

/** Links we can count, so that a visit and a new lead can be tied to the post they came from. */

const ABC = "abcdefghjkmnpqrstuvwxyz23456789"; // no 0/o, 1/l/i: people type these
export const newCode = (n = 7): string => Array.from({ length: n }, () => ABC[crypto.randomInt(ABC.length)]).join("");

const appUrl = () => (process.env.APP_URL || "http://localhost:3000").replace(/\/$/, "");
export const linkUrl = (code: string): string => `${appUrl()}/l/${code}`;
export const formUrl = (slug: string): string => `${appUrl()}/f/${slug}`;

/** Captions there cannot hold a link, so posts point to the one in the profile. */
export const canHoldLink = (platform: string): boolean => !/^(instagram|tiktok)$/i.test(platform);

/** '' (nowhere), 'form', or an https address. */
export function checkDestination(raw: string): string {
  const s = raw.trim();
  if (!s || s === "form") return s;
  let u: URL;
  try { u = new URL(/^[a-z][a-z0-9+.-]*:/i.test(s) ? s : `https://${s}`); } catch { throw new Error("That web address is not valid."); }
  if (u.protocol !== "https:" || u.username || u.password || !u.hostname.includes(".")) throw new Error("Use a full web address that starts with https://");
  if (u.toString().length > 1000) throw new Error("That web address is too long.");
  return u.toString();
}

export interface NewLink { clientId: string; code: string; target: string; postId?: string | null; platform?: string; label?: string }
export const saveLink = (db: Pick<PoolClient, "query">, l: NewLink) =>
  db.query(`INSERT INTO tracked_links (client_id, code, post_id, platform, label, target) VALUES ($1,$2,$3,$4,$5,$6)`,
    [l.clientId, l.code, l.postId ?? null, l.platform ?? "", (l.label ?? "").slice(0, 200), l.target]);

/** Previews and scanners open links too. An empty name is never a person's browser. */
const ROBOT = /bot|crawl|spider|slurp|preview|facebookexternalhit|whatsapp|skype|curl|wget|python|headless|monitor|scan|fetch|node|java\/|go-http/i;
export const isRobot = (userAgent: string): boolean => !userAgent || ROBOT.test(userAgent);

/** Where a link leads now, or null when it does not exist. Other sites get the usual campaign tags and our code. Pure. */
export function destinationOf(l: { code: string; target: string; platform: string; slug: string | null }): string | null {
  if (l.target === "form") return l.slug ? `${formUrl(l.slug)}?l=${l.code}` : null;
  const u = new URL(l.target);
  const tags = { utm_source: l.platform || "studio", utm_medium: "social", studio_link: l.code };
  for (const [k, v] of Object.entries(tags)) if (!u.searchParams.has(k)) u.searchParams.set(k, v);
  return u.toString();
}

/**
 * Follows a link and counts the visit. The same browser counts once in 30 minutes; for that we hold a
 * keyed hash of its address in the rate limiter, never the address, and nothing at all in the database.
 */
export async function followLink(code: string, visitor: { ip: string; userAgent: string }, count = true): Promise<string | null> {
  if (!/^[a-z0-9]{4,20}$/.test(code)) return null;
  const l = await asSystem(async (db) => (await db.query<{ id: string; client_id: string; code: string; target: string; platform: string; slug: string | null }>(
    `SELECT l.id, l.client_id, l.code, l.target, l.platform, f.slug
       FROM tracked_links l LEFT JOIN lead_forms f ON f.client_id = l.client_id AND f.enabled WHERE l.code=$1`, [code])).rows[0]);
  if (!l) return null;
  if (count && !isRobot(visitor.userAgent)) {
    try {
      const who = sign(`visit:${code}:${visitor.ip}:${visitor.userAgent}`);
      if ((await rateLimit(`visit:${who}`, 1, 30 * 60_000)).ok) await asSystem((db) => db.query(`INSERT INTO link_visits (link_id, client_id) VALUES ($1,$2)`, [l.id, l.client_id]));
    } catch (e) { console.error("[links] visit not counted:", (e as Error).message); } // never keep a customer waiting for a counter
  }
  return destinationOf(l);
}

/** The link for a social profile, made once per platform. */
export async function profileLink(clientId: string, platform: string): Promise<string> {
  const find = () => tOne<{ code: string }>(clientId, `SELECT code FROM tracked_links WHERE client_id=$1 AND post_id IS NULL AND platform=$2 AND target='form' ORDER BY created_at LIMIT 1`, [clientId, platform]);
  const old = await find();
  if (old) return old.code;
  const code = newCode();
  await tMany(clientId, `INSERT INTO tracked_links (client_id, code, platform, label, target) VALUES ($1,$2,$3,$4,'form')`, [clientId, code, platform, `${platform} profile`]);
  return (await find())!.code;
}

export interface CameFrom { platform: string; label: string; goal_id: string | null; hook: string | null }
/** The post or profile that brought a lead. */
export const cameFrom = (clientId: string, leadId: string) =>
  tOne<CameFrom>(clientId,
    `SELECT l.platform, l.label, p.goal_id, ${OPENING} AS hook FROM leads d JOIN tracked_links l ON l.id = d.link_id LEFT JOIN campaign_posts p ON p.id = l.post_id
      WHERE d.id=$2 AND d.client_id=$1`, [clientId, leadId]);
