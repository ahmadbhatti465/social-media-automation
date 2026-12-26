import { usd } from "./format";
import { tOne } from "./tenant";
import type { Client } from "./types";
import { workspacesOf, type Workspace } from "./workspaces";

export interface ClientFacts {
  timezone: string; country: string; currency: string; content_language: string; cap: number;
  to_send: number; with_client: number; changes: number; sent_at: string | null; next_post: string | null; failed: number;
  broken: string[]; channels: number; working: number; leads: number; cost: number; halted: boolean;
  /** The campaign to open first: one the client wants changed, or else the oldest that is waiting. */
  open_goal: string | null;
}
export interface Problem { text: string; href: string; level: "danger" | "warn" }
export interface ClientRow extends Workspace { facts: ClientFacts; waitingDays: number; problems: Problem[] }

const MISSED_DAYS = 4;
const n = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

/** What needs somebody's attention, worst first. Pure. */
export function problemsOf(w: Pick<Workspace, "status">, f: ClientFacts, waitingDays: number): Problem[] {
  const out: Problem[] = [];
  const add = (when: boolean, level: Problem["level"], text: string, href: string) => { if (when) out.push({ level, text, href }); };
  const goal = f.open_goal ? `/command-center/${f.open_goal}` : "/command-center";
  const money = (v: number) => usd(v, f as unknown as Client);
  add(w.status !== "active", "danger", "Workspace is suspended", "/settings");
  add(f.halted, "danger", "Everything is stopped", "/command-center");
  add(f.failed > 0, "danger", n(f.failed, "post failed", "posts failed"), "/command-center");
  add(f.broken.length > 0, "danger", `Reconnect ${f.broken.join(", ")}`, "/settings");
  add(f.cap > 0 && f.cost >= f.cap, "danger", `AI limit of ${money(f.cap)} reached`, "/settings");
  add(f.changes > 0, "warn", n(f.changes, "change asked for", "changes asked for"), goal);
  add(f.with_client > 0 && waitingDays >= MISSED_DAYS, "warn", `No answer for ${waitingDays} days`, goal);
  add(f.to_send > 0, "warn", n(f.to_send, "post to check and send", "posts to check and send"), goal);
  add(f.cap > 0 && f.cost >= f.cap * 0.8 && f.cost < f.cap, "warn", `Close to the AI limit of ${money(f.cap)}`, "/settings");
  add(f.channels === 0, "warn", "No account connected", "/settings");
  add(!f.next_post && !f.to_send && !f.with_client && !f.changes && !f.working, "warn", "Nothing planned", "/plan");
  return out;
}

const score = (r: ClientRow) => r.problems.reduce((s, p) => s + (p.level === "danger" ? 100 : 1), 0);
/** Problems first, then by name. Pure. */
export const byNeed = (a: ClientRow, b: ClientRow) => score(b) - score(a) || a.name.localeCompare(b.name);

const factsOf = (id: string) => tOne<ClientFacts>(id, `
  WITH open AS (SELECT goal_id, min(sent_at) AS sent_at FROM approval_links
                 WHERE client_id=$1 AND revoked_at IS NULL AND finished_at IS NULL AND expires_at > now() GROUP BY goal_id),
       undecided AS (SELECT p.id, p.goal_id, p.scheduled_at, p.change_requested_at IS NOT NULL AND p.change_done_at IS NULL AS asked, o.sent_at
                       FROM campaign_posts p JOIN campaign_goals g ON g.id=p.goal_id LEFT JOIN open o ON o.goal_id=p.goal_id
                      WHERE p.client_id=$1 AND p.approval_status='pending' AND p.publish_status='none' AND g.status='AWAITING_APPROVAL')
  SELECT (SELECT goal_id FROM undecided ORDER BY asked DESC, scheduled_at LIMIT 1) AS open_goal, c.timezone, c.country, c.currency, c.content_language, c.monthly_cost_cap_usd::float AS cap,
         (SELECT count(*) FROM undecided WHERE NOT asked AND sent_at IS NULL)::int AS to_send,
         (SELECT count(*) FROM undecided WHERE NOT asked AND sent_at IS NOT NULL)::int AS with_client,
         (SELECT count(*) FROM undecided WHERE asked)::int AS changes,
         (SELECT min(sent_at) FROM undecided WHERE NOT asked) AS sent_at,
         (SELECT min(scheduled_at) FROM campaign_posts WHERE client_id=$1 AND approval_status='approved' AND publish_status='queued' AND scheduled_at > now()) AS next_post,
         (SELECT count(*) FROM campaign_posts WHERE client_id=$1 AND publish_status='failed' AND scheduled_at > now() - interval '30 days')::int AS failed,
         ARRAY(SELECT platform FROM social_accounts WHERE client_id=$1 AND (status='error' OR problem <> '')
               UNION SELECT platform FROM social_connections WHERE client_id=$1 AND refresh_enc='' AND expires_at < now() ORDER BY 1) AS broken,
         ((SELECT count(*) FROM social_accounts WHERE client_id=$1 AND status <> 'disconnected') + (SELECT count(*) FROM social_connections WHERE client_id=$1))::int AS channels,
         (SELECT count(*) FROM campaign_goals WHERE client_id=$1 AND status IN ('QUEUED','RESEARCHING','PLANNING_CONTENT','GENERATING_ASSETS'))::int AS working,
         (SELECT count(*) FROM leads WHERE client_id=$1 AND created_at >= date_trunc('month', now() AT TIME ZONE c.timezone) AT TIME ZONE c.timezone)::int AS leads,
         (SELECT coalesce(sum(cost_usd),0) FROM cost_ledger WHERE client_id=$1 AND created_at >= date_trunc('month', now()))::float AS cost,
         coalesce((SELECT kill_switch FROM workspace_settings WHERE client_id=$1), false) AS halted
    FROM clients c WHERE c.id=$1`, [id]);

/** One workspace's numbers and what needs somebody there. */
export async function attentionOf(w: Pick<Workspace, "id" | "status">, now = new Date()): Promise<Pick<ClientRow, "facts" | "waitingDays" | "problems"> | null> {
  const facts = await factsOf(w.id);
  if (!facts) return null;
  const waitingDays = facts.sent_at ? Math.max(0, Math.floor((now.getTime() - new Date(facts.sent_at).getTime()) / 864e5)) : 0;
  return { facts, waitingDays, problems: problemsOf(w, facts, waitingDays) };
}

/** Every workspace this person works in. Each is read under its own tenant rules, a few at a time. */
export async function clientsOverview(userId: string, now = new Date()): Promise<ClientRow[]> {
  const all = await workspacesOf(userId), rows: ClientRow[] = [];
  for (let i = 0; i < all.length; i += 4) {
    rows.push(...(await Promise.all(all.slice(i, i + 4).map(async (w) => {
      const found = await attentionOf(w, now);
      return found && { ...w, ...found };
    }))).filter((r) => r !== null));
  }
  return rows.sort(byNeed);
}
