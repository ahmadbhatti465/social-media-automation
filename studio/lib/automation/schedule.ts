import { localTime, zonedTime } from "../time";

/** What can run in the background, and when, in the workspace's own time. Pure. */

type Clock = readonly [hour: number, minute: number];
export interface TaskDef {
  label: string;
  what: string;
  when: string;
  days: readonly number[];      // 0 = Sunday
  /** Only on this day of the month, whatever the weekday. */
  monthDay?: number;
  times: readonly Clock[];
  /** A run this late is skipped, so an outage does not end in calls or emails at the wrong hour. */
  graceMin: number;
  /** Contacts people outside the workspace. */
  contacts?: boolean;
}

const EVERY_DAY = [0, 1, 2, 3, 4, 5, 6] as const;
const WEEKDAYS = [1, 2, 3, 4, 5] as const;
const everyFiveMinutes: Clock[] = Array.from({ length: 12 * 12 }, (_, i) => [8 + Math.floor(i / 12), (i % 12) * 5] as const);

export const TASKS = {
  competitors: { label: "Competitor check", what: "Looks at your competitors' new posts and drafts up to 3 ideas from what worked.", when: "Every day at 05:30", days: EVERY_DAY, times: [[5, 30]], graceMin: 180 },
  ideas: { label: "Weekly ideas", what: "Drafts 5 content ideas.", when: "Mondays at 06:00", days: [1], times: [[6, 0]], graceMin: 180 },
  scoring: { label: "Lead scoring", what: "Scores new leads that have no score yet.", when: "Every day at 07:00", days: EVERY_DAY, times: [[7, 0]], graceMin: 180 },
  produce: { label: "Content production", what: "Turns up to 3 ideas into finished posts. They wait for your approval.", when: "Every day at 07:30", days: EVERY_DAY, times: [[7, 30]], graceMin: 180 },
  report: { label: "Weekly report", what: "Emails the week's results to the workspace owners.", when: "Mondays at 08:00", days: [1], times: [[8, 0]], graceMin: 180 },
  monthly: { label: "Monthly results", what: "Emails the owners what last month's posts brought in: visits, leads, bookings and the best post.", when: "On the 1st at 08:00", days: EVERY_DAY, monthDay: 1, times: [[8, 0]], graceMin: 3 * 24 * 60 },
  plan: { label: "Monthly plan", what: "Writes next month's posts a week early and tells you when they are ready to check.", when: "Checks every day at 06:15", days: EVERY_DAY, times: [[6, 15]], graceMin: 12 * 60 },
  reactivation: { label: "Win back old leads", what: "Emails up to 10 leads you have not contacted for 30 days.", when: "Tuesdays at 09:00", days: [2], times: [[9, 0]], graceMin: 120, contacts: true },
  calls: { label: "AI calls", what: "Calls leads who agreed to be contacted, best score first, up to 2 at a time.", when: "Monday to Friday, 08:00 to 20:00", days: WEEKDAYS, times: everyFiveMinutes, graceMin: 5, contacts: true },
} as const satisfies Record<string, TaskDef>;

export type TaskName = keyof typeof TASKS;
export const isTask = (t: string): t is TaskName => Object.hasOwn(TASKS, t);

/** The first time after `after` that the task is due. Throws on an unknown time zone. */
export function nextRun(task: TaskName, tz: string, after: Date): Date {
  const def: TaskDef = TASKS[task];
  const today = localTime(after, tz);
  for (let d = 0; d <= (def.monthDay ? 32 : 8); d++) {
    if (!def.days.includes((today.weekday + d) % 7)) continue;
    if (def.monthDay && new Date(Date.UTC(today.year, today.month - 1, today.day + d)).getUTCDate() !== def.monthDay) continue;
    for (const [hour, minute] of def.times) {
      const at = zonedTime({ ...today, day: today.day + d, hour, minute }, tz);
      if (at > after) return at;
    }
  }
  throw new Error(`no next run for ${task}`);
}

export const tooLate = (task: TaskName, slot: Date, now: Date): boolean => now.getTime() - slot.getTime() > TASKS[task].graceMin * 60_000;
