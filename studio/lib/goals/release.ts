import type { PoolClient } from "pg";

import { sMany, sSql, tOne } from "../tenant";
import { captureError } from "../ops/errors";
import { enqueueAdvance, enqueuePublish } from "./queue";
import { nextSlot } from "./timing";

export interface Release { id: string; at: Date }

/**
 * Puts a campaign's approved posts in line, each at its own time, while others
 * may still be waiting for an answer. Runs in the caller's transaction; the
 * caller enqueues what it returns once that has committed.
 */
export async function releasePosts(db: PoolClient, clientId: string, goalId: string, now = new Date()): Promise<Release[]> {
  // Two approvals at once must not both take the same free slot.
  await db.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`release:${clientId}`]);
  const { rows } = await db.query<{ id: string; platform: string; scheduled_at: Date }>(
    `SELECT id, platform, scheduled_at FROM campaign_posts WHERE goal_id=$1 AND client_id=$2 AND approval_status='approved' AND publish_status='none' ORDER BY scheduled_at, id FOR UPDATE`, [goalId, clientId]);
  if (!rows.length) return [];
  const tz = (await db.query<{ timezone: string }>(`SELECT timezone FROM clients WHERE id=$1`, [clientId])).rows[0].timezone;
  const others = (await db.query<{ platform: string; at: Date }>(
    `SELECT platform, scheduled_at AS at FROM campaign_posts
      WHERE client_id=$1 AND approval_status <> 'rejected' AND publish_status <> 'failed' AND id <> ALL($2) AND scheduled_at > $3`,
    [clientId, rows.map((r) => r.id), new Date(now.getTime() - 3 * 36e5)])).rows;
  const taken = (platform: string) => others.filter((o) => o.platform === platform).map((o) => new Date(o.at));
  const out: Release[] = [];
  // Those on time first: a late post must not take the place of one that is not.
  const onTime = (r: { scheduled_at: Date }) => r.scheduled_at.getTime() >= now.getTime();
  for (const r of [...rows.filter(onTime), ...rows.filter((x) => !onTime(x))]) {
    const at = nextSlot(r.scheduled_at, tz, taken(r.platform), now);
    others.push({ platform: r.platform, at });
    await db.query(`UPDATE campaign_posts SET publish_status='queued', scheduled_at=$3, updated_at=now() WHERE id=$1 AND client_id=$2`, [r.id, clientId, at]);
    out.push({ id: r.id, at });
  }
  return out;
}

const GIVE_UP_DAYS = 30;

/** Repairs what a lost queue would leave behind, and closes posts nobody ever decided. Run from the worker. */
export async function sweepPosts(now = new Date()): Promise<{ requeued: number; closed: number }> {
  const late = await sMany<{ id: string; client_id: string; scheduled_at: Date }>(
    `SELECT p.id, p.client_id, p.scheduled_at FROM campaign_posts p JOIN clients c ON c.id=p.client_id
      WHERE c.status='active' AND p.publish_status='queued' AND p.approval_status='approved' AND p.scheduled_at < $1 LIMIT 200`, [new Date(now.getTime() - 10 * 60_000)]);
  // A post that is only waiting its turn still has its job, and the same job is not added twice.
  for (const p of late) await enqueuePublish(p.client_id, p.id, p.scheduled_at);
  const old = await sMany<{ id: string; client_id: string; goal_id: string }>(
    `SELECT id, client_id, goal_id FROM campaign_posts WHERE approval_status='pending' AND publish_status='none' AND scheduled_at < $1 LIMIT 200`, [new Date(now.getTime() - GIVE_UP_DAYS * 864e5)]);
  for (const p of old) {
    const { follow, rejectPost } = await import("./review");
    try { // one that somebody decides at this moment must not stop the others
      await follow(await rejectPost(p.client_id, p.id), p.client_id, p.goal_id);
      await sSql(`UPDATE campaign_posts SET last_error=$2 WHERE id=$1`, [p.id, `Closed: nobody approved it within ${GIVE_UP_DAYS} days of its date.`]);
    } catch (e) { await captureError(e, { source: "scheduler", location: "posts", clientId: p.client_id }); }
  }
  // A campaign that was saved but never reached the queue. One with a step logged has been picked up.
  const lost = await sMany<{ id: string; client_id: string }>(
    `SELECT g.id, g.client_id FROM campaign_goals g JOIN clients c ON c.id=g.client_id
      WHERE c.status='active' AND g.status='QUEUED' AND g.created_at BETWEEN $1::timestamptz - interval '2 days' AND $1::timestamptz - interval '10 minutes' LIMIT 100`, [now]);
  for (const g of lost) {
    if (await tOne(g.client_id, `SELECT 1 FROM agent_steps WHERE goal_id=$1 LIMIT 1`, [g.id])) continue;
    await enqueueAdvance(g.client_id, g.id, { tag: "start" }); // the same name as the first time, so never twice at once
  }
  return { requeued: late.length, closed: old.length };
}
