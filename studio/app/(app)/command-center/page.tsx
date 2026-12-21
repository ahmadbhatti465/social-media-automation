import Link from "next/link";
import { createGoalAction, saveAutopilotAction } from "@/lib/goal-actions";
import { requireUser } from "@/lib/auth";
import { resolveClient } from "@/lib/queries";
import { listGoals } from "@/lib/goals/queries";
import { withTenant } from "@/lib/tenant";
import { fmtTime, titleCase } from "@/lib/format";
import { statusBadge } from "./status-badge";

export const dynamic = "force-dynamic";

const PLATFORMS = [["linkedin", "LinkedIn"], ["x", "X"], ["instagram", "Instagram"], ["meta", "Meta / Facebook"]];

export default async function CommandCenter() {
  const user = await requireUser();
  const client = await resolveClient(user);
  const [goals, settings] = await Promise.all([
    listGoals(client.id),
    withTenant(client.id, async (db) => (await db.query(`SELECT autopilot_mode, medium_auto FROM workspace_settings WHERE client_id=$1`, [client.id])).rows[0]),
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
          <form action={createGoalAction} className="card-pad stack">
            <textarea className="input" name="objective" rows={3} required minLength={8} placeholder="e.g. Drive 50 demo requests from founders in the next 2 weeks" />
            <input className="input" name="audience" placeholder="Target audience (e.g. B2B SaaS founders)" />
            <div className="row" style={{ gap: 14, flexWrap: "wrap" }}>
              {PLATFORMS.map(([v, l]) => (
                <label key={v} className="tiny"><input type="checkbox" name="platforms" value={v} defaultChecked={v === "linkedin"} /> {l}</label>
              ))}
            </div>
            <div className="row" style={{ gap: 10 }}>
              <input className="input" type="number" name="days" min={1} max={60} defaultValue={7} aria-label="Timeframe in days" />
              <input className="input" type="number" name="budget" min={1} max={500} defaultValue={25} aria-label="AI spend cap in USD" />
            </div>
            <p className="tiny faint">Timeframe (days) · AI spend cap (USD)</p>
            <input className="input" name="tone" placeholder="Brand voice (e.g. warm, direct, no jargon)" />
            <input className="input" name="banned" placeholder="Banned words, comma-separated" />
            <input className="input" name="kpi" placeholder="Success metric (e.g. 50 link clicks)" />
            <button className="btn btn-primary btn-ripple" type="submit">Launch agents</button>
          </form>
        </section>

        <section className="card">
          <div className="card-head"><h3>Autonomy</h3></div>
          <form action={saveAutopilotAction} className="card-pad stack">
            <p className="tiny">Low-risk work (research, drafting, images, analytics) always runs automatically. Publishing to your live accounts always waits for approval unless you turn Autopilot on.</p>
            <label className="tiny"><input type="checkbox" name="autopilot" defaultChecked={!!settings?.autopilot_mode} /> <strong>Autopilot</strong> — publish posts that pass the brand check without asking</label>
            <label className="tiny"><input type="checkbox" name="medium_auto" defaultChecked={!!settings?.medium_auto} /> Auto-run medium-risk actions (e.g. boosting within budget)</label>
            <button className="btn" type="submit" disabled={user.role !== "owner"}>Save</button>
            {user.role !== "owner" ? <p className="tiny faint">Only workspace owners can change this.</p> : null}
          </form>
        </section>
      </div>

      <section className="card" style={{ marginTop: 22 }}>
        <div className="card-head"><h3>Goals</h3></div>
        <div className="card-pad">
          {goals.length === 0 ? <p className="tiny faint">No goals yet. Launch your first one above.</p> : (
            <table className="table">
              <thead><tr><th>Objective</th><th>Platforms</th><th>Status</th><th>Posts</th><th>AI cost</th><th>Started</th></tr></thead>
              <tbody>
                {goals.map((g) => (
                  <tr key={g.id}>
                    <td><Link href={`/command-center/${g.id}`}>{g.objective.slice(0, 80)}</Link></td>
                    <td>{g.platforms.map(titleCase).join(", ")}</td>
                    <td>{statusBadge(g.status)}{g.pending ? <span className="tiny"> · {g.pending} to review</span> : null}</td>
                    <td>{g.posts}</td>
                    <td>${g.cost_usd.toFixed(2)}</td>
                    <td>{fmtTime(new Date(g.created_at))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </section>
    </>
  );
}
