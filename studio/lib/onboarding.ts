import { audit } from "./audit";
import { can } from "./rbac";
import { withTenant } from "./tenant";
import type { SessionUser } from "./types";

export type StepId = "workspace" | "voice" | "connect" | "campaign" | "guardrails" | "team" | "plan";
export interface OnboardingStep { id: StepId; title: string; done: boolean; optional: boolean }
export interface Onboarding { steps: OnboardingStep[]; dismissed: boolean; complete: boolean; remaining: number }

interface Facts { named: boolean; voice: boolean; connected: boolean; campaign: boolean; guarded: boolean; teammates: boolean; paid: boolean; dismissed: boolean }

/** Progress comes from what exists, so work done outside the wizard counts too. Pure. */
export function onboardingFrom(f: Facts): Onboarding {
  const steps: OnboardingStep[] = [
    { id: "workspace", title: "Name your workspace", done: f.named, optional: false },
    { id: "voice", title: "Teach it your voice", done: f.voice, optional: false },
    // Drafts can be written and approved without an account, and the platforms may take days to say yes.
    { id: "connect", title: "Connect a social account", done: f.connected, optional: true },
    { id: "campaign", title: "Draft your first campaign", done: f.campaign, optional: false },
    { id: "guardrails", title: "Set spending limits for agents", done: f.guarded, optional: true },
    { id: "team", title: "Invite a teammate", done: f.teammates, optional: true },
    { id: "plan", title: "Choose a plan", done: f.paid, optional: true },
  ];
  const remaining = steps.filter((s) => !s.optional && !s.done).length;
  return { steps, dismissed: f.dismissed, complete: remaining === 0, remaining };
}

export async function getOnboarding(clientId: string): Promise<Onboarding> {
  return withTenant(clientId, async (db) => onboardingFrom((await db.query<Facts>(
    `SELECT coalesce((SELECT onboarding ? 'workspace_at' FROM workspace_settings WHERE client_id=$1), false) AS named,
            coalesce((SELECT onboarding ? 'dismissed_at' FROM workspace_settings WHERE client_id=$1), false) AS dismissed,
            EXISTS (SELECT 1 FROM brand_memory WHERE client_id=$1 AND kind IN ('tone','sample')) AS voice,
            EXISTS (SELECT 1 FROM social_connections WHERE client_id=$1) OR EXISTS (SELECT 1 FROM social_accounts WHERE client_id=$1) AS connected,
            EXISTS (SELECT 1 FROM campaign_goals WHERE client_id=$1) AS campaign,
            EXISTS (SELECT 1 FROM policies WHERE client_id=$1 AND agent_id IS NULL) AS guarded,
            (SELECT count(*) FROM memberships WHERE client_id=$1) > 1 OR EXISTS (SELECT 1 FROM invites WHERE client_id=$1) AS teammates,
            EXISTS (SELECT 1 FROM subscriptions WHERE client_id=$1 AND status IN ('active','trialing')) AS paid`, [clientId])).rows[0]));
}

/** Only people who can finish setup are asked to. */
export const shouldOnboard = async (user: SessionUser): Promise<boolean> => {
  if (!user.client_id || user.support || !can(user.role, "manage_agents")) return false;
  const o = await getOnboarding(user.client_id);
  return !o.complete && !o.dismissed;
};

const mark = (clientId: string, key: "workspace_at" | "dismissed_at") =>
  withTenant(clientId, (db) => db.query(
    `INSERT INTO workspace_settings (client_id, onboarding) VALUES ($1, jsonb_build_object($2::text, now()))
     ON CONFLICT (client_id) DO UPDATE SET onboarding = workspace_settings.onboarding || EXCLUDED.onboarding`, [clientId, key]));

export async function nameWorkspace(clientId: string, userId: string, i: { name: string; company: string; city: string; timezone: string }): Promise<void> {
  const name = i.name.trim().replace(/\s+/g, " ");
  if (name.length < 2 || name.length > 80) throw new Error("Use a name of 2 to 80 characters.");
  if (i.city.length > 80) throw new Error("That city name is too long.");
  if (i.company.length > 120) throw new Error("That company name is too long.");
  try { new Intl.DateTimeFormat("en", { timeZone: i.timezone }); } catch { throw new Error("Pick a valid time zone."); }
  await withTenant(clientId, async (db) => {
    const before = (await db.query<{ timezone: string }>(`SELECT timezone FROM clients WHERE id=$1 FOR UPDATE`, [clientId])).rows[0]?.timezone;
    await db.query(`UPDATE clients SET name=$2, brokerage=$3, timezone=$4, brand_json = brand_json || jsonb_build_object('city', $5::text) WHERE id=$1`, [clientId, name, i.company.trim(), i.timezone, i.city.trim()]);
    // The scheduler works the next runs out again (lib/automation/service.ts).
    if (before !== i.timezone) await db.query(`UPDATE workspace_schedules SET next_run_at=NULL WHERE client_id=$1 AND enabled`, [clientId]);
  });
  await mark(clientId, "workspace_at");
  await audit({ clientId, actor: { type: "user", id: userId }, action: "workspace.rename", meta: { name } });
}

export const dismissOnboarding = (clientId: string) => mark(clientId, "dismissed_at");
