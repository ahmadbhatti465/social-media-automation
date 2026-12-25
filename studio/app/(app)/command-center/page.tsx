import { hasRole } from "@/lib/rbac";
import Link from "next/link";
import { disconnectAction, saveAutopilotAction } from "@/lib/goal-actions";
import { ADAPTERS, PLATFORM_IDS } from "@/lib/platforms";
import { listConnections } from "@/lib/platforms/connections";
import { requireUser } from "@/lib/auth";
import { resolveClient } from "@/lib/queries";
import { listGoals } from "@/lib/goals/queries";
import { withTenant } from "@/lib/tenant";
import { fmtTime, usd, titleCase } from "@/lib/format";
import { GoalForm } from "./goal-form";
import { statusBadge } from "./status-badge";

export const dynamic = "force-dynamic";

export default async function CommandCenter() {
  const user = await requireUser();
  const client = await resolveClient(user);
  const [goals, settings, connections] = await Promise.all([
    listGoals(client.id),
    withTenant(client.id, async (db) => (await db.query(`SELECT autopilot_mode, medium_auto, auto_reply_enabled FROM workspace_settings WHERE client_id=$1`, [client.id])).rows[0]),
    listConnections(client.id),
  ]);

  return (
    <>
      <div className="page-head animate-in delay-75">
        <div>
          <h1>Command Center</h1>
          <p>Tell the agents what you want to achieve. They research, plan, write, check and queue the posts — nothing goes live without your approval unless Autopilot is on.</p>
        </div>
      </div>

      <div className="grid grid-2" style={{ alignItems: "start" }}>
        <section className="card">
          <div className="card-head"><h3>Launch a goal</h3></div>
          <div className="card-pad"><GoalForm client={client} /></div>
        </section>

        <section className="card">
          <div className="card-head"><h3>Autonomy</h3></div>
          <form action={saveAutopilotAction} className="card-pad stack">
            <p className="tiny">Low-risk work (research, drafting, images, analytics) always runs automatically. Publishing to your live accounts always waits for approval unless you turn Autopilot on.</p>
            <label className="tiny"><input type="checkbox" name="autopilot" defaultChecked={!!settings?.autopilot_mode} /> <strong>Autopilot</strong> — publish posts that pass the brand check without asking</label>
            <label className="tiny"><input type="checkbox" name="medium_auto" defaultChecked={!!settings?.medium_auto} /> Auto-run medium-risk actions (e.g. boosting within budget)</label>
            <label className="tiny"><input type="checkbox" name="auto_reply" defaultChecked={!!settings?.auto_reply_enabled} /> Auto-reply to routine FAQ comments (needs medium-risk auto-run or Autopilot; everything else is queued for you)</label>
            <button className="btn btn-primary" type="submit" disabled={!hasRole(user.role, "admin")}>Save</button>
            {!hasRole(user.role, "admin") ? <p className="tiny faint">Only workspace admins can change this.</p> : null}
          </form>
        </section>
      </div>

      <section className="card section-top">
        <div className="card-head"><h3>Connected accounts</h3><Link href="/command-center/memory">What it knows about you</Link></div>
        <div className="card-pad stack">
          <div className="table-wrap"><table className="table">
            <tbody>
              {PLATFORM_IDS.map((id) => {
                const a = ADAPTERS[id];
                const c = connections.find((x) => x.platform === id);
                return (
                  <tr key={id}>
                    <td>{a.label}</td>
                    <td>{c ? <>Connected as <strong>{c.label}</strong>{c.expiresAt ? <span className="tiny faint"> · token renews automatically</span> : null}</> : a.configured() ? <span className="faint">Not connected — posts go through Postiz if set up</span> : <span className="faint">Not configured on this server</span>}</td>
                    <td className="right">
                      {c ? (
                        <form action={disconnectAction}><input type="hidden" name="platform" value={id} /><button className="btn btn-ghost" type="submit" disabled={!hasRole(user.role, "admin")}>Disconnect</button></form>
                      ) : a.configured() && hasRole(user.role, "admin") ? <a className="btn" href={`/api/oauth/${id}/start`}>Connect</a> : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table></div>
          <p className="tiny faint">Connected accounts publish directly and report real metrics. Disconnecting deletes our stored tokens; also remove the app in the platform&apos;s settings to revoke access.</p>
        </div>
      </section>

      <section className="card section-top">
        <div className="card-head"><h3>Goals</h3></div>
        <div className="card-pad">
          {goals.length === 0 ? <p className="tiny faint">No goals yet. Launch your first one above.</p> : (
            <div className="table-wrap"><table className="table">
              <thead><tr><th>Objective</th><th>Platforms</th><th>Status</th><th>Posts</th><th>AI cost</th><th>Started</th></tr></thead>
              <tbody>
                {goals.map((g) => (
                  <tr key={g.id}>
                    <td><Link href={`/command-center/${g.id}`}>{g.objective.slice(0, 80)}</Link></td>
                    <td>{g.platforms.map(titleCase).join(", ")}</td>
                    <td>{statusBadge(g.status)}{g.pending ? <span className="tiny"> · {g.pending} to review</span> : null}</td>
                    <td>{g.posts}</td>
                    <td>{usd(g.cost_usd, client, 2)}</td>
                    <td>{fmtTime(new Date(g.created_at), client)}</td>
                  </tr>
                ))}
              </tbody>
            </table></div>
          )}
        </div>
      </section>
    </>
  );
}
