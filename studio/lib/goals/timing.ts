import { atLocalHour } from "../time";

interface Planned { dayOffset: number; hour: number }

/** Drafting and approving take a while; a post planned sooner than this after launch would already be late. */
const HEADROOM_MS = 60 * 60_000;

/**
 * When a planned post goes out: `hour` is a clock hour in the workspace's time
 * zone, `dayOffset` counts from the launch day. If the launch comes too late in
 * the day for the first posts, the whole plan starts tomorrow, which keeps the
 * order and spacing the strategist chose. Depends only on the goal and its
 * plan, so a resumed job gets the same answer.
 */
export function postTime(startsAt: Date, tz: string, plan: Planned[], post: Planned): Date {
  const firstDay = Math.min(...plan.map((p) => p.dayOffset));
  const late = plan.some((p) => p.dayOffset === firstDay && atLocalHour(startsAt, tz, p.dayOffset, p.hour).getTime() < startsAt.getTime() + HEADROOM_MS);
  return atLocalHour(startsAt, tz, post.dayOffset + (late ? 1 : 0), post.hour);
}
