/** Wall-clock maths in a named time zone. Pure; no server-local time anywhere. */

export interface LocalTime { year: number; month: number; day: number; hour: number; minute: number; weekday: number }

const formats = new Map<string, Intl.DateTimeFormat>();
function format(tz: string): Intl.DateTimeFormat {
  let f = formats.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone: tz, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric",
    });
    formats.set(tz, f);
  }
  return f;
}

export function isTimeZone(tz: string): boolean {
  if (!tz) return false;
  try { format(tz); return true; } catch { return false; }
}

function read(at: Date, tz: string) {
  const p: Record<string, number> = {};
  for (const { type, value } of format(tz).formatToParts(at)) p[type] = Number(value);
  return p;
}

/** What a clock on the wall in `tz` shows at this moment. Throws on an unknown zone. */
export function localTime(at: Date, tz: string): LocalTime {
  const p = read(at, tz);
  return { year: p.year, month: p.month, day: p.day, hour: p.hour, minute: p.minute, weekday: new Date(Date.UTC(p.year, p.month - 1, p.day)).getUTCDay() };
}

const offsetAt = (at: number, tz: string): number => {
  const whole = Math.floor(at / 1000) * 1000;
  const p = read(new Date(whole), tz);
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - whole;
};

/**
 * The moment a wall clock in `tz` shows this time. `day` may run past the end of
 * the month. A time the clocks skip moves forward by the skipped hour; a time
 * that happens twice means the first one.
 */
export function zonedTime(t: { year: number; month: number; day: number; hour: number; minute?: number }, tz: string): Date {
  const wall = Date.UTC(t.year, t.month - 1, t.day, t.hour, t.minute ?? 0);
  // The offset only changes at a clock change, so a day either side brackets it.
  const before = offsetAt(wall - 864e5, tz), after = offsetAt(wall + 864e5, tz);
  const first = wall - before;
  if (offsetAt(first, tz) === before) return new Date(first);
  const second = wall - after;
  return new Date(offsetAt(second, tz) === after ? second : first);
}

/** `hour` o'clock in `tz`, `days` calendar days after the local date of `from`. */
export function atLocalHour(from: Date, tz: string, days: number, hour: number, minute = 0): Date {
  const l = localTime(from, tz);
  return zonedTime({ ...l, day: l.day + days, hour, minute }, tz);
}

const pad = (n: number) => String(n).padStart(2, "0");

/** Value for `<input type="datetime-local">`, in the workspace's time. */
export function toLocalInput(at: Date | string | null, tz: string): string {
  if (!at) return "";
  const l = localTime(new Date(at), tz);
  return `${l.year}-${pad(l.month)}-${pad(l.day)}T${pad(l.hour)}:${pad(l.minute)}`;
}

/** Reads a date-time. One without an offset (a form field, or an AI caller) is in the workspace's time. */
export function fromLocalInput(value: string, tz: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::\d{2}(?:\.\d+)?)?$/.exec(value.trim());
  if (m) return zonedTime({ year: +m[1], month: +m[2], day: +m[3], hour: +m[4], minute: +m[5] }, tz);
  const d = new Date(value);
  return value.trim() && !Number.isNaN(d.getTime()) ? d : null;
}

export function timeOfDay(at: Date, tz: string): "morning" | "afternoon" | "evening" {
  const { hour } = localTime(at, tz);
  return hour < 12 ? "morning" : hour < 18 ? "afternoon" : "evening";
}
