/** Which day, channel and subject each post of a month gets. Pure: the AI only writes, so the number promised is the number made. */

export interface MonthSlot { slot: number; platform: string; dayOffset: number; theme: string }

/** Days a new plan leaves for writing and approval when it starts in a month that is already under way. */
export const START_DELAY_DAYS = 3;
/** A month with fewer days left than this waits for the next one. */
export const MIN_DAYS = 5;

export const daysIn = (year: number, month: number): number => new Date(Date.UTC(year, month, 0)).getUTCDate();

/** Posts for what is left of the month, in proportion. */
export const shareOf = (posts: number, days: number, ofDays: number): number => Math.max(1, Math.min(posts, Math.round((posts * days) / ofDays)));

/** `dayOffset` counts from the first day. Channels take turns; subjects move on so that each one reaches every channel. */
export function monthSlots(posts: number, days: number, platforms: string[], themes: string[]): MonthSlot[] {
  return Array.from({ length: posts }, (_, i) => ({
    slot: i,
    platform: platforms[i % platforms.length]!,
    dayOffset: Math.min(days - 1, Math.floor(((i + 0.5) * days) / posts)),
    theme: themes.length ? themes[(i + Math.floor(i / platforms.length)) % themes.length]! : "",
  }));
}

/** A sensible hour, and never within three hours of another post on the same channel and day. */
export function spreadHours<T extends { platform: string; dayOffset: number; hour: number }>(posts: T[]): T[] {
  const used = new Map<string, number[]>();
  return posts.map((p) => {
    const key = `${p.platform}|${p.dayOffset}`, taken = used.get(key) ?? [];
    let hour = Math.min(20, Math.max(8, p.hour));
    if (taken.some((t) => Math.abs(t - hour) < 3)) hour = [9, 13, 17, 20].find((h) => taken.every((t) => Math.abs(t - h) >= 3)) ?? hour;
    used.set(key, [...taken, hour]);
    return { ...p, hour };
  });
}

const words = (s: string) => new Set(s.toLowerCase().normalize("NFKD").replace(/[^\p{L}\p{N}\s]/gu, "").split(/\s+/).filter((w) => w.length > 2));

/** The same opening again, or nearly. */
export function repeats(hook: string, others: string[]): boolean {
  const a = words(hook), same = hook.trim().toLowerCase();
  return others.some((o) => {
    if (o.trim().toLowerCase() === same) return true;
    const b = words(o);
    const shared = [...a].filter((w) => b.has(w)).length;
    return a.size >= 3 && b.size >= 3 && shared / Math.min(a.size, b.size) >= 0.8;
  });
}
