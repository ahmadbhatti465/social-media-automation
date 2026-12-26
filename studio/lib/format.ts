import { localeFor } from "./locale";

export function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(" ");
}

/** Where the reader is. Pass the workspace: it decides time zone, currency and date order. */
export type Where = { timezone?: string; country?: string; currency?: string };

/** An amount in the workspace's own currency, such as a property price. */
export function money(value: number | string | null | undefined, w?: Where): string {
  return Number(value ?? 0).toLocaleString(localeFor(w?.country), { style: "currency", currency: w?.currency || "USD", maximumFractionDigits: 0 });
}

/** What the platform itself costs. Always US dollars, whatever the workspace's currency. */
export function usd(value: number | string | null | undefined, w?: Where, digits = 0): string {
  return Number(value ?? 0).toLocaleString(localeFor(w?.country), { style: "currency", currency: "USD", minimumFractionDigits: digits, maximumFractionDigits: digits });
}

export function num(value: number | string | null | undefined, w?: Where): string {
  return Number(value ?? 0).toLocaleString(localeFor(w?.country));
}

export const area = (size: number | null | undefined, unit: string | undefined, w?: Where): string => `${num(size, w)} ${unit === "sqm" ? "m²" : "sq ft"}`;

export function pct(value: number | null | undefined): string {
  if (value === null || value === undefined) return "—";
  return `${Math.round(value)}%`;
}

/** Without a workspace, dates use the server's time zone and US order. */
export function fmtDate(value: string | Date | null | undefined, w?: Where): string {
  if (!value) return "—";
  const d = typeof value === "string" ? new Date(value) : value;
  return d.toLocaleDateString(localeFor(w?.country), { month: "short", day: "numeric", timeZone: w?.timezone });
}

export function fmtDateTime(value: string | Date | null | undefined, w?: Where): string {
  if (!value) return "—";
  const d = typeof value === "string" ? new Date(value) : value;
  return d.toLocaleString(localeFor(w?.country), {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone: w?.timezone,
  });
}

export function fmtTime(value: string | Date | null | undefined, w?: Where): string {
  if (!value) return "—";
  const d = typeof value === "string" ? new Date(value) : value;
  return d.toLocaleTimeString(localeFor(w?.country), { hour: "numeric", minute: "2-digit", timeZone: w?.timezone });
}

export function relative(value: string | Date | null | undefined, w?: Where): string {
  if (!value) return "—";
  const d = typeof value === "string" ? new Date(value) : value;
  const diff = Date.now() - d.getTime();
  const abs = Math.abs(diff);
  const mins = Math.round(abs / 60000);
  const suffix = diff >= 0 ? "ago" : "from now";
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ${suffix}`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours}h ${suffix}`;
  const days = Math.round(hours / 24);
  if (days < 30) return `${days}d ${suffix}`;
  return fmtDate(d, w);
}

export function initials(name: string | null | undefined): string {
  return (name || "?")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]!.toUpperCase())
    .join("");
}

export function truncate(text: string, n: number): string {
  if (text.length <= n) return text;
  return `${text.slice(0, n - 1).trimEnd()}…`;
}

/** Names that do not follow the rule. */
const NAMES: Record<string, string> = { meta: "Facebook", linkedin: "LinkedIn", tiktok: "TikTok", youtube: "YouTube", gbp: "Google Business Profile", dm: "DM" };

export function titleCase(text: string): string {
  const name = NAMES[text.toLowerCase()];
  if (name) return name;
  return text.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

export function duration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  const m = Math.floor(s / 60);
  const rest = s % 60;
  return m ? `${m}m ${rest}s` : `${rest}s`;
}
