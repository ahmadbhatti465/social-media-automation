import { atLocalHour, localTime } from "../time";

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

const GAP_MS = 2 * 60 * 60_000;
const LATE_OK_MS = 2 * 60 * 60_000;

/**
 * When a post that has been approved goes out. On time, it keeps its time. Up to
 * two hours late, it goes out in a few minutes. Later than that, it takes the
 * same clock hour on the next free day. Never within two hours of another post on
 * the same channel. Pure.
 */
export function nextSlot(planned: Date, tz: string, taken: Date[], now: Date): Date {
  if (planned.getTime() >= now.getTime()) return planned;
  const free = (at: Date) => !taken.some((t) => Math.abs(t.getTime() - at.getTime()) < GAP_MS);
  const soon = new Date(now.getTime() + 5 * 60_000);
  if (now.getTime() - planned.getTime() <= LATE_OK_MS && free(soon)) return soon;
  const { hour, minute } = localTime(planned, tz);
  for (let d = 0; ; d++) {
    const at = atLocalHour(now, tz, d, hour, minute);
    if (at.getTime() > now.getTime() && (free(at) || d > 90)) return at;
  }
}
