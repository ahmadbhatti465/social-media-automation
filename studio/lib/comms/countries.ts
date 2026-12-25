import { countryName } from "../locale";
import { localTime } from "../time";

/** Opening hours by weekday, 0 = Sunday: [from, to) in the person's local time. No entry means not that day. */
type Hours = Partial<Record<0 | 1 | 2 | 3 | 4 | 5 | 6, readonly [number, number]>>;

export interface CountryRules {
  calls: Hours;
  texts: Hours;
  /** Used when a number does not say where in the country it is: the time must be allowed in all of them. */
  zones: string[];
}

const week = (days: number[], from: number, to: number): Hours => Object.fromEntries(days.map((d) => [d, [from, to]]));
const MON_FRI = [1, 2, 3, 4, 5], MON_SAT = [...MON_FRI, 6];

/**
 * Where people may be called by the AI or texted, and when. Everywhere, both need
 * the person's written consent first (lib/comms/gate.ts), and a country that is not
 * here is blocked. The hours are the stricter end of the public rules. They are a
 * starting point for a lawyer, not legal advice.
 */
export const RULES: Record<string, CountryRules> = {
  US: { calls: week(MON_SAT, 8, 20), texts: week(MON_SAT, 8, 20), zones: ["America/New_York", "America/Los_Angeles"] },
  GB: { calls: week(MON_SAT, 9, 20), texts: week(MON_SAT, 9, 20), zones: ["Europe/London"] },
  CA: { calls: { ...week(MON_FRI, 9, 20), 6: [10, 18] }, texts: { ...week(MON_FRI, 9, 20), 6: [10, 18] }, zones: ["America/St_Johns", "America/Vancouver"] },
  AU: { calls: { ...week(MON_FRI, 9, 20), 6: [9, 17] }, texts: { ...week(MON_FRI, 9, 20), 6: [9, 17] }, zones: ["Australia/Sydney", "Australia/Perth"] },
};

/**
 * Countries switched on for this installation. Rules above that no lawyer has signed
 * off stay off: add the code to COMMS_APPROVED_COUNTRIES once one has.
 */
export function approvedCountries(): string[] {
  return (process.env.COMMS_APPROVED_COUNTRIES || "US").split(",").map((c) => c.trim().toUpperCase()).filter((c) => c in RULES);
}

export const rulesFor = (country: string): CountryRules | null => (approvedCountries().includes(country) ? RULES[country] : null);

/** Whether it is a permitted time where the person is. An unknown or broken zone is never open. */
export function openNow(hours: Hours, zones: string[], now: Date): boolean {
  if (!zones.length) return false;
  try {
    return zones.every((z) => {
      const t = localTime(now, z);
      const h = hours[t.weekday as 0];
      return !!h && t.hour >= h[0] && t.hour < h[1];
    });
  } catch { return false; }
}

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
export const hoursText = (h: Hours): string => {
  const groups: { days: number[]; at: string }[] = [];
  for (const d of [1, 2, 3, 4, 5, 6, 0] as const) {
    if (!h[d]) continue;
    const at = `${h[d]![0]}:00 to ${h[d]![1]}:00`;
    if (groups.at(-1)?.at === at) groups.at(-1)!.days.push(d); else groups.push({ days: [d], at });
  }
  return groups.map((g) => `${DAYS[g.days[0]]}${g.days.length > 1 ? `–${DAYS[g.days.at(-1)!]}` : ""} ${g.at}`).join(", ");
};

export const countryStatus = () => Object.entries(RULES).map(([code, r]) => ({
  code, name: countryName(code), on: approvedCountries().includes(code), hours: hoursText(r.calls),
}));
