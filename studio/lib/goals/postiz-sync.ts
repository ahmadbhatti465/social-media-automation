import { logStep } from "../agents/steps";
import { RateLimitedError } from "../agents/retry";
import { meterPostPublished } from "../billing/events";
import { acquire, specFor } from "../platforms/bucket";
import { listChannels, listPosts, postizConfigured, postizMock, postNumbers, type RemotePost } from "../postiz";
import { sMany, tMany, tSql } from "../tenant";
import { leadsFrom } from "./queries";

/** Postiz takes a post at once and publishes it afterwards, so we go back to see what became of it. */
const CONFIRM_HOURS = 72;
const NUMBERS_DAYS = 14;

const workspaces = async (): Promise<string[]> =>
  (await sMany<{ client_id: string }>(`SELECT DISTINCT client_id FROM social_accounts WHERE postiz_integration_id <> ''`)).map((r) => r.client_id);

/** Asks for one request out of the reading share. False: that share is used up for now. */
async function mayRead(): Promise<boolean> {
  try { await acquire("shared:postiz-read", specFor("postiz-read"), { maxWaitMs: 0 }); return true; }
  catch (e) { if (e instanceof RateLimitedError) return false; throw e; }
}

interface Waiting { id: string; goal_id: string; client_id: string; platform: string; external_post_id: string; at: Date }

/** Marks posts as really live, with their address, or as failed with the platform's reason. */
export async function confirmPosts(now = new Date()): Promise<{ live: number; failed: number }> {
  const out = { live: 0, failed: 0 };
  const posts: Waiting[] = [], items: { id: string; client_id: string; ids: string[]; at: Date }[] = [];
  for (const c of await workspaces()) {
    posts.push(...await tMany<Waiting>(c,
      `SELECT id, goal_id, client_id, platform, external_post_id, published_at AS at FROM campaign_posts
        WHERE client_id=$1 AND published_via='postiz' AND publish_status='published' AND confirmed_at IS NULL AND published_at > $2`,
      [c, new Date(now.getTime() - CONFIRM_HOURS * 36e5)]));
    items.push(...(await tMany<{ id: string; client_id: string; postiz_post_id: string; at: Date }>(c,
      `SELECT id, client_id, postiz_post_id, coalesce(scheduled_at, updated_at) AS at FROM content_items
        WHERE client_id=$1 AND status='scheduled' AND postiz_post_id <> '' AND postiz_post_id NOT LIKE 'mock-%'
          AND coalesce(scheduled_at, updated_at) BETWEEN $2 AND $3`, [c, new Date(now.getTime() - CONFIRM_HOURS * 36e5), now]))
      .map((i) => ({ ...i, ids: i.postiz_post_id.split(",") })));
  }
  if (!posts.length && !items.length) return out;
  if (!(await mayRead())) return out;
  const first = Math.min(...[...posts, ...items].map((p) => new Date(p.at).getTime()));
  const remote = new Map<string, RemotePost>((await listPosts(new Date(first - 36e5), new Date(now.getTime() + 36e5))).map((p) => [p.id, p]));

  for (const p of posts) {
    const r = remote.get(p.external_post_id);
    if (r?.state === "PUBLISHED") {
      const url = /^https:\/\//.test(r.releaseURL) ? r.releaseURL : "";
      const n = (await tSql(p.client_id, `UPDATE campaign_posts SET confirmed_at=$3, post_url=$4, updated_at=now() WHERE id=$1 AND client_id=$2 AND confirmed_at IS NULL`, [p.id, p.client_id, now, url])).rowCount;
      if (n) { await meterPostPublished(p.client_id, p.id); out.live++; }
    } else if (r?.state === "ERROR") {
      const why = `${p.platform} did not publish it${r.error ? `: ${r.error}` : ""}`.slice(0, 500);
      const n = (await tSql(p.client_id, `UPDATE campaign_posts SET publish_status='failed', last_error=$3, updated_at=now() WHERE id=$1 AND client_id=$2 AND publish_status='published'`, [p.id, p.client_id, why])).rowCount;
      if (n) { await logStep({ clientId: p.client_id, goalId: p.goal_id, role: "publisher", status: "error", message: why }); out.failed++; }
    }
  }
  for (const i of items) {
    const states = i.ids.map((id) => remote.get(id)?.state);
    if (states.some((s) => s === "ERROR")) {
      await tSql(i.client_id, `UPDATE content_items SET status='failed', feedback=$3 WHERE id=$1 AND client_id=$2`, [i.id, i.client_id, i.ids.map((id) => remote.get(id)?.error).filter(Boolean).join("; ").slice(0, 500) || "The platform did not publish it."]);
      out.failed++;
    } else if (states.every((s) => s === "PUBLISHED")) {
      await tSql(i.client_id, `UPDATE content_items SET status='published', updated_at=now() WHERE id=$1 AND client_id=$2`, [i.id, i.client_id]);
      out.live++;
    }
  }
  return out;
}

/** Reads each post's numbers about once a day for two weeks, the ones waiting longest first, as far as the allowance goes. */
export async function readNumbers(now = new Date()): Promise<number> {
  const due: { id: string; client_id: string; external_post_id: string; last: Date | null }[] = [];
  for (const c of await workspaces()) {
    due.push(...await tMany<(typeof due)[number]>(c,
      `SELECT p.id, p.client_id, p.external_post_id, (SELECT max(captured_at) FROM post_metrics m WHERE m.post_id=p.id) AS last
         FROM campaign_posts p
        WHERE p.client_id=$1 AND p.published_via='postiz' AND p.publish_status='published' AND p.confirmed_at IS NOT NULL
          AND p.published_at BETWEEN $2 AND $3
          AND (p.numbers_tried_at IS NULL OR p.numbers_tried_at < $4)`,
      [c, new Date(now.getTime() - NUMBERS_DAYS * 864e5), new Date(now.getTime() - 12 * 36e5), new Date(now.getTime() - 22 * 36e5)]));
  }
  due.sort((a, b) => (a.last?.getTime() ?? 0) - (b.last?.getTime() ?? 0));
  let read = 0;
  for (const p of due) {
    if (!(await mayRead())) break;
    // Noted first: a post Postiz cannot count must not use up tomorrow's allowance as well.
    await tSql(p.client_id, `UPDATE campaign_posts SET numbers_tried_at=$3 WHERE id=$1 AND client_id=$2`, [p.id, p.client_id, now]);
    let n;
    try { n = await postNumbers(p.external_post_id); } catch (e) { if (e instanceof RateLimitedError) break; continue; }
    if (!n) continue;
    await tSql(p.client_id, `INSERT INTO post_metrics (post_id, client_id, captured_at, impressions, reach, clicks, engagements, leads) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [p.id, p.client_id, now, n.impressions, n.reach, n.clicks, n.engagements, await leadsFrom(p.client_id, p.id)]);
    read++;
  }
  return read;
}

/** Notes channels that were removed, turned off or must be connected again, before a post fails because of it. */
export async function checkChannels(): Promise<number> {
  const mine = await sMany<{ client_id: string; platform: string; postiz_integration_id: string; problem: string }>(
    `SELECT client_id, platform, postiz_integration_id, problem FROM social_accounts WHERE postiz_integration_id <> ''`);
  if (!mine.length || !(await mayRead())) return 0;
  const channels = new Map((await listChannels()).map((c) => [c.id, c]));
  let bad = 0;
  for (const a of mine) {
    const c = channels.get(a.postiz_integration_id);
    const problem = c ? c.problem : "No longer in Postiz";
    if (problem) bad++;
    if (problem !== a.problem) await tSql(a.client_id, `UPDATE social_accounts SET problem=$3, status=$4 WHERE client_id=$1 AND platform=$2`, [a.client_id, a.platform, problem, problem ? "error" : "connected"]);
  }
  return bad;
}

let channelsAt = 0;
/** One round, run from the worker every few minutes. */
export async function syncPostiz(now = new Date()): Promise<string | undefined> {
  if (postizMock() || !postizConfigured()) return;
  try {
    if (now.getTime() - channelsAt > 6 * 36e5) { await checkChannels(); channelsAt = now.getTime(); }
    const c = await confirmPosts(now);
    const read = await readNumbers(now);
    return c.live || c.failed || read ? `live=${c.live} failed=${c.failed} numbers=${read}` : undefined;
  } catch (e) {
    if (e instanceof RateLimitedError) return "waiting for Postiz's hourly limit";
    throw e;
  }
}
