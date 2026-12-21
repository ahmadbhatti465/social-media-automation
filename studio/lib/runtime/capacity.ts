import type { PoolClient } from "pg";

import { audit } from "../audit";
import { billingEnforced, loadBillingState } from "../billing/entitlements";
import { withTenant } from "../tenant";

export interface Limits { agents: number; concurrent_runs: number; runs_per_month: number; tokens_per_month: number; seats: number }

const UNLIMITED = Number.MAX_SAFE_INTEGER;
const DEFAULTS: Limits = { agents: UNLIMITED, concurrent_runs: 4, runs_per_month: UNLIMITED, tokens_per_month: UNLIMITED, seats: UNLIMITED };

/** Plan limits with safe defaults (pure). Billing off = no plan ceilings except a sane concurrency. */
export function limitsFrom(json: Record<string, unknown> | null | undefined, enforced = true): Limits {
  if (!enforced) return { ...DEFAULTS };
  const n = (k: keyof Limits) => (typeof json?.[k] === "number" && (json[k] as number) > 0 ? (json[k] as number) : DEFAULTS[k]);
  return { agents: n("agents"), concurrent_runs: n("concurrent_runs"), runs_per_month: n("runs_per_month"), tokens_per_month: n("tokens_per_month"), seats: n("seats") };
}

const cache = new Map<string, { at: number; limits: Limits }>();
const TTL = 30_000;
export const clearLimitsCache = () => cache.clear();

export async function limitsFor(db: PoolClient, clientId: string): Promise<Limits> {
  const hit = cache.get(clientId);
  if (hit && Date.now() - hit.at < TTL) return hit.limits;
  const limits = billingEnforced() ? limitsFrom((await loadBillingState(db, clientId)).plan.limits_json) : limitsFrom(null, false);
  cache.set(clientId, { at: Date.now(), limits });
  return limits;
}

export interface Usage { agents: number; executing: number; open: number; runsThisPeriod: number; tokensThisPeriod: number; members: number; pendingInvites: number }

export async function getCapacity(clientId: string): Promise<{ limits: Limits; usage: Usage; periodStart: Date }> {
  return withTenant(clientId, async (db) => {
    const state = await loadBillingState(db, clientId);
    const limits = billingEnforced() ? limitsFrom(state.plan.limits_json) : limitsFrom(null, false);
    const u = (await db.query<Usage>(
      `SELECT (SELECT count(*) FROM agents WHERE client_id=$1)::int AS agents,
              (SELECT count(*) FROM runs WHERE client_id=$1 AND status='RUNNING' AND locked_until > now())::int AS executing,
              (SELECT count(*) FROM runs WHERE client_id=$1 AND status IN ('QUEUED','RUNNING','AWAITING_APPROVAL'))::int AS open,
              (SELECT count(*) FROM runs WHERE client_id=$1 AND created_at >= $2 AND mode='live')::int AS "runsThisPeriod",
              (SELECT coalesce(sum(quantity),0)*1000 FROM billable_events WHERE client_id=$1 AND period_start=$2 AND event_kind='usage.kilotoken')::int AS "tokensThisPeriod",
              (SELECT count(*) FROM memberships WHERE client_id=$1)::int AS members,
              (SELECT count(*) FROM invites WHERE client_id=$1 AND accepted_at IS NULL AND expires_at > now())::int AS "pendingInvites"`,
      [clientId, state.period.start])).rows[0];
    return { limits, usage: u, periodStart: state.period.start };
  });
}

/** Maximum open (queued + running + waiting) runs per allowed concurrent slot, so a backlog can't grow without bound. */
export const OPEN_RUNS_PER_SLOT = 25;

export function startBlocked(limits: Limits, usage: Usage): string | null {
  if (usage.runsThisPeriod >= limits.runs_per_month) return `Monthly run limit reached (${limits.runs_per_month.toLocaleString()}). Upgrade to start more runs.`;
  if (usage.open >= limits.concurrent_runs * OPEN_RUNS_PER_SLOT) return `Too many open runs (${usage.open}). Wait for some to finish or cancel a few.`;
  return null;
}
export const tokensBlocked = (limits: Limits, usage: Usage): string | null =>
  usage.tokensThisPeriod >= limits.tokens_per_month ? `Monthly token allowance reached (${limits.tokens_per_month.toLocaleString()}).` : null;

export async function assertCanStartRun(clientId: string, dryRun = false): Promise<void> {
  const h = await haltState(clientId);
  if (h.halted) throw new Error(`Agents are halted: ${h.reason || "kill switch is on"}.`);
  if (dryRun) return; // dry runs don't count against the monthly run limit
  const { limits, usage } = await getCapacity(clientId);
  const why = startBlocked(limits, usage);
  if (why) throw new Error(why);
}

export async function assertCanCreateAgent(clientId: string): Promise<void> {
  const { limits, usage } = await getCapacity(clientId);
  if (usage.agents >= limits.agents) throw new Error(`Your plan allows ${limits.agents} agents. Upgrade to add more.`);
}

export async function assertSeatAvailable(clientId: string): Promise<void> {
  const { limits, usage } = await getCapacity(clientId);
  if (usage.members + usage.pendingInvites >= limits.seats) throw new Error(`Your plan allows ${limits.seats} seats (including pending invites). Upgrade to add more.`);
}

// ── kill switch ─────────────────────────────────────────────────────────────

export async function haltState(clientId: string): Promise<{ halted: boolean; reason: string; at: Date | null }> {
  const r = await withTenant(clientId, async (db) => (await db.query<{ kill_switch: boolean; kill_switch_reason: string; kill_switch_at: Date | null }>(
    `SELECT kill_switch, kill_switch_reason, kill_switch_at FROM workspace_settings WHERE client_id=$1`, [clientId])).rows[0]);
  return { halted: !!r?.kill_switch, reason: r?.kill_switch_reason ?? "", at: r?.kill_switch_at ?? null };
}

export async function setKillSwitch(clientId: string, userId: string, on: boolean, reason: string): Promise<void> {
  await withTenant(clientId, (db) => db.query(
    `INSERT INTO workspace_settings (client_id, kill_switch, kill_switch_reason, kill_switch_at) VALUES ($1,$2,$3, CASE WHEN $2 THEN now() END)
     ON CONFLICT (client_id) DO UPDATE SET kill_switch=$2, kill_switch_reason=$3, kill_switch_at = CASE WHEN $2 THEN now() ELSE NULL END, updated_at=now()`,
    [clientId, on, on ? reason.slice(0, 200) : ""]));
  await audit({ clientId, actor: { type: "user", id: userId }, action: on ? "killswitch.on" : "killswitch.off", meta: { reason: reason.slice(0, 200) } });
}
