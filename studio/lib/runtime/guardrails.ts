import { z } from "zod";

import type { RiskTier } from "../agents/risk";

/**
 * Policy-as-data. A policy can only RESTRICT: it is evaluated after the
 * autonomy/workspace risk gate and can add approvals, denials and limits, never
 * remove them. Workspace and agent policies are merged strictest-wins.
 */
export const Effect = z.enum(["allow", "require_approval", "deny"]);
export type EffectT = z.infer<typeof Effect>;

export const ToolRule = z.object({
  effect: Effect.default("allow"),
  max_per_run: z.number().int().min(1).max(1000).optional(),
  max_per_day: z.number().int().min(1).max(100000).optional(),
}).strict();

export const TimeWindow = z.object({
  tz: z.string().max(60).default("UTC"),
  days: z.array(z.number().int().min(0).max(6)).min(1).max(7).default([1, 2, 3, 4, 5]), // 0 = Sunday
  start: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).default("09:00"),
  end: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).default("17:00"),
  outside: z.enum(["require_approval", "deny"]).default("require_approval"),
}).strict();

export const Rules = z.object({
  tools: z.record(z.string().regex(/^[a-z][a-z0-9_]{1,39}$/), ToolRule).default({}),
  require_approval_tiers: z.array(z.enum(["LOW", "MEDIUM", "HIGH"])).max(3).default([]),
  time_window: TimeWindow.optional(),
  max_run_usd: z.number().min(0.01).max(1000).optional(),
  max_day_usd: z.number().min(0.01).max(100000).optional(),
  approvals: z.object({
    required_role: z.enum(["approver", "admin", "owner"]).default("approver"),
    ttl_hours: z.number().int().min(1).max(168).optional(),
    escalate_after_hours: z.number().int().min(1).max(168).optional(),
    no_self_approval: z.boolean().default(false),
  }).strict().default({ required_role: "approver", no_self_approval: false }),
  redact_pii: z.boolean().default(false),
  injection: z.enum(["off", "flag", "block"]).default("flag"),
  output_rules: z.object({
    banned_phrases: z.array(z.string().min(1).max(100)).max(50).default([]),
    must_include: z.array(z.string().min(1).max(100)).max(20).default([]),
    max_chars: z.number().int().min(50).max(100000).optional(),
  }).strict().optional(),
}).strict();
export type RulesT = z.infer<typeof Rules>;

export interface MergedRules {
  tools: Record<string, { effect: EffectT; max_per_run?: number; max_per_day?: number }>;
  require_approval_tiers: RiskTier[];
  time_windows: z.infer<typeof TimeWindow>[];
  max_run_usd?: number;
  max_day_usd?: number;
  approvals: { required_role: "approver" | "admin" | "owner"; ttl_hours?: number; escalate_after_hours?: number; no_self_approval: boolean };
  redact_pii: boolean;
  injection: "off" | "flag" | "block";
  output_rules: { banned_phrases: string[]; must_include: string[]; max_chars?: number };
}

const EFFECT_RANK: Record<EffectT, number> = { allow: 0, require_approval: 1, deny: 2 };
const ROLE_RANK = { approver: 1, admin: 2, owner: 3 } as const;
const INJ_RANK = { off: 0, flag: 1, block: 2 } as const;
const minDef = (a?: number, b?: number) => (a === undefined ? b : b === undefined ? a : Math.min(a, b));

export const EMPTY_MERGED: MergedRules = {
  tools: {}, require_approval_tiers: [], time_windows: [],
  approvals: { required_role: "approver", no_self_approval: false },
  redact_pii: false, injection: "flag", output_rules: { banned_phrases: [], must_include: [] },
};

/** Merge any number of rule sets; the result is never looser than any input. */
export function mergeRules(list: RulesT[]): MergedRules {
  const out: MergedRules = structuredClone(EMPTY_MERGED);
  for (const r of list) {
    for (const [tool, rule] of Object.entries(r.tools)) {
      const cur = out.tools[tool] ?? { effect: "allow" as EffectT };
      out.tools[tool] = {
        effect: EFFECT_RANK[rule.effect] > EFFECT_RANK[cur.effect] ? rule.effect : cur.effect,
        max_per_run: minDef(cur.max_per_run, rule.max_per_run),
        max_per_day: minDef(cur.max_per_day, rule.max_per_day),
      };
    }
    out.require_approval_tiers = [...new Set([...out.require_approval_tiers, ...r.require_approval_tiers])];
    if (r.time_window) out.time_windows.push(r.time_window);
    out.max_run_usd = minDef(out.max_run_usd, r.max_run_usd);
    out.max_day_usd = minDef(out.max_day_usd, r.max_day_usd);
    const a = r.approvals;
    if (ROLE_RANK[a.required_role] > ROLE_RANK[out.approvals.required_role]) out.approvals.required_role = a.required_role;
    out.approvals.ttl_hours = minDef(out.approvals.ttl_hours, a.ttl_hours);
    out.approvals.escalate_after_hours = minDef(out.approvals.escalate_after_hours, a.escalate_after_hours);
    out.approvals.no_self_approval ||= a.no_self_approval;
    out.redact_pii ||= r.redact_pii;
    if (INJ_RANK[r.injection] > INJ_RANK[out.injection]) out.injection = r.injection;
    if (r.output_rules) {
      out.output_rules.banned_phrases = [...new Set([...out.output_rules.banned_phrases, ...r.output_rules.banned_phrases])];
      out.output_rules.must_include = [...new Set([...out.output_rules.must_include, ...r.output_rules.must_include])];
      out.output_rules.max_chars = minDef(out.output_rules.max_chars, r.output_rules.max_chars);
    }
  }
  return out;
}

/** True when `now` falls inside the window (handles overnight windows and time zones). */
export function inWindow(now: Date, w: z.infer<typeof TimeWindow>): boolean {
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = new Intl.DateTimeFormat("en-US", { timeZone: w.tz, weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(now);
  } catch { return false; } // unknown tz fails closed
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  const day = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(get("weekday"));
  const mins = Number(get("hour")) * 60 + Number(get("minute"));
  const [sh, sm] = w.start.split(":").map(Number);
  const [eh, em] = w.end.split(":").map(Number);
  const s = sh * 60 + sm, e = eh * 60 + em;
  if (s <= e) return w.days.includes(day) && mins >= s && mins < e;
  // Overnight (e.g. 22:00-06:00): the after-midnight part belongs to the previous day's window.
  if (mins >= s) return w.days.includes(day);
  return mins < e && w.days.includes((day + 6) % 7);
}

export interface EvalInput {
  tool: string;
  tier: RiskTier;
  rules: MergedRules;
  /** Result of the autonomy/workspace risk gate. */
  baseGate: "allow" | "needs_approval";
  /** A human already approved this exact call. */
  approved: boolean;
  /** The run has read content that looked like a prompt injection. */
  tainted: boolean;
  dryRun: boolean;
  now: Date;
  usage: { toolRun: number; toolDay: number };
}
export interface Decision {
  effect: "allow" | "needs_approval" | "deny";
  reasons: string[];
  requiredRole: "approver" | "admin" | "owner";
  ttlHours?: number;
  escalateAfterHours?: number;
}

export function evaluateToolCall(i: EvalInput): Decision {
  const base = { requiredRole: i.rules.approvals.required_role, ttlHours: i.rules.approvals.ttl_hours, escalateAfterHours: i.rules.approvals.escalate_after_hours };
  const rule = i.rules.tools[i.tool];

  // Hard stops apply even to calls a human approved.
  if (rule?.effect === "deny") return { ...base, effect: "deny", reasons: [`policy denies the tool "${i.tool}"`] };
  if (rule?.max_per_run !== undefined && i.usage.toolRun >= rule.max_per_run) return { ...base, effect: "deny", reasons: [`"${i.tool}" is limited to ${rule.max_per_run} call(s) per run`] };
  if (rule?.max_per_day !== undefined && i.usage.toolDay >= rule.max_per_day) return { ...base, effect: "deny", reasons: [`"${i.tool}" is limited to ${rule.max_per_day} call(s) per day`] };

  if (i.approved) return { ...base, effect: "allow", reasons: ["approved by a human"] };
  // Dry runs simulate side effects, so nothing needs a human.
  if (i.dryRun) return { ...base, effect: "allow", reasons: ["dry run: side effects are simulated"] };

  const reasons: string[] = [];
  if (i.baseGate === "needs_approval") reasons.push(`${i.tier}-risk action requires approval at this autonomy level`);
  if (rule?.effect === "require_approval") reasons.push(`policy requires approval for "${i.tool}"`);
  if (i.rules.require_approval_tiers.includes(i.tier)) reasons.push(`policy requires approval for ${i.tier}-risk actions`);
  if (i.tainted && i.tier !== "LOW") reasons.push("this run read content that looked like a prompt injection");
  if (i.tier !== "LOW") {
    for (const w of i.rules.time_windows) {
      if (!inWindow(i.now, w)) {
        if (w.outside === "deny") return { ...base, effect: "deny", reasons: [`outside the allowed time window (${w.start}-${w.end} ${w.tz})`] };
        reasons.push(`outside the allowed time window (${w.start}-${w.end} ${w.tz})`);
      }
    }
  }
  return reasons.length ? { ...base, effect: "needs_approval", reasons } : { ...base, effect: "allow", reasons: [] };
}
