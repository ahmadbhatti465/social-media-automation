/** Pure billing maths: no I/O, fully unit-tested. */

export const EVENT_KINDS = [
  "task.goal_completed",
  "task.run_succeeded",
  "outcome.post_published",
  "outcome.lead",
  "outcome.tool_success",
  "usage.kilotoken",
  "usage.call_minute",
  "usage.sms_segment",
] as const;
export type EventKind = (typeof EVENT_KINDS)[number];
export type EventType = "task" | "outcome" | "usage";

export const typeOf = (kind: EventKind): EventType => kind.split(".")[0] as EventType;

export interface PriceRow { plan: string; event_kind: string; credits_per_unit: number }

/** Plan-specific price wins over the '*' default; unknown kinds cost nothing. */
export function creditsPerUnit(kind: string, plan: string, book: PriceRow[]): number {
  const specific = book.find((r) => r.plan === plan && r.event_kind === kind);
  const base = book.find((r) => r.plan === "*" && r.event_kind === kind);
  return Number((specific ?? base)?.credits_per_unit ?? 0);
}

const round4 = (n: number) => Math.round(n * 1e4) / 1e4;

export function creditsFor(kind: string, quantity: number, plan: string, book: PriceRow[]): number {
  if (!(quantity > 0)) return 0;
  return round4(quantity * creditsPerUnit(kind, plan, book));
}

/** The slice of `add` that lands beyond the plan's included credits. */
export function overageOf(usedBefore: number, add: number, included: number): number {
  const over = usedBefore + add - Math.max(included, usedBefore);
  return round4(Math.max(0, Math.min(add, over)));
}

export interface Period { start: Date; end: Date }

/** Subscription period when one is live, otherwise the UTC calendar month. */
export function periodFor(now: Date, sub?: { start: Date | null; end: Date | null } | null): Period {
  if (sub?.start && sub?.end && sub.end > now) return { start: sub.start, end: sub.end };
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
  return { start, end };
}

export interface AccessInput {
  clientStatus: string;          // clients.status
  subStatus: string | null;      // subscriptions.status (null = none)
  pastDueSince: Date | null;
  usedCredits: number;
  includedCredits: number;
  hardCap: boolean;
  now: Date;
  graceDays?: number;
}
export interface Access { canRun: boolean; reason: string; code: "ok" | "workspace" | "payment" | "credits" }

export function evaluateAccess(i: AccessInput): Access {
  if (i.clientStatus !== "active") {
    return { canRun: false, code: "workspace", reason: `Workspace is ${i.clientStatus}.` };
  }
  if (i.subStatus === "unpaid" || i.subStatus === "incomplete") {
    return { canRun: false, code: "payment", reason: "Subscription payment is incomplete. Update billing to continue." };
  }
  if (i.subStatus === "past_due" && i.pastDueSince) {
    const graceMs = (i.graceDays ?? 3) * 864e5;
    if (i.now.getTime() - i.pastDueSince.getTime() > graceMs) {
      return { canRun: false, code: "payment", reason: "Payment is overdue. Update billing to resume agents." };
    }
  }
  if (i.hardCap && i.usedCredits >= i.includedCredits) {
    if (i.subStatus === "trialing") return { canRun: false, code: "credits", reason: `Trial credits used (${Math.round(i.usedCredits)}/${i.includedCredits}). New credits arrive when your paid plan starts.` };
    return { canRun: false, code: "credits", reason: `Included credits used (${Math.round(i.usedCredits)}/${i.includedCredits}). Upgrade to continue.` };
  }
  return { canRun: true, code: "ok", reason: "" };
}

/** Plans whose Stripe subscription is honoured as a paid entitlement. */
export const ENTITLING_STATUSES = ["trialing", "active", "past_due"] as const;

/** Free days on a first subscription. The card is taken up front, and a trial never runs past its credits. */
export const trialDays = (): number => {
  const n = Number(process.env.STRIPE_TRIAL_DAYS || 14);
  return Number.isInteger(n) && n >= 0 && n <= 90 ? n : 14;
};
