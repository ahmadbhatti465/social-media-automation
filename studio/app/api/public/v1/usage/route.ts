import { getBillingState } from "@/lib/billing/entitlements";
import { getCapacity } from "@/lib/runtime/capacity";
import { authPublic, isResponse } from "@/lib/public/api";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const auth = await authPublic(req, "usage:read");
  if (isResponse(auth)) return auth;
  const [b, c] = await Promise.all([getBillingState(auth.clientId), getCapacity(auth.clientId)]);
  const lim = (n: number) => (n >= Number.MAX_SAFE_INTEGER ? null : n);
  return Response.json({
    plan: b.plan.code, period_start: b.period.start.toISOString(), period_end: b.period.end.toISOString(),
    credits_used: b.usedCredits, credits_included: b.plan.included_credits, overage_credits: b.overageCredits,
    runs_this_period: c.usage.runsThisPeriod, tokens_this_period: c.usage.tokensThisPeriod, open_runs: c.usage.open,
    limits: { concurrent_runs: lim(c.limits.concurrent_runs), runs_per_month: lim(c.limits.runs_per_month), tokens_per_month: lim(c.limits.tokens_per_month), agents: lim(c.limits.agents) },
  });
}
