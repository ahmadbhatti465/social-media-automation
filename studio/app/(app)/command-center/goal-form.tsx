import { createGoalAction } from "@/lib/goal-actions";
import { packFor } from "@/lib/industries";
import type { Client } from "@/lib/types";

const PLATFORMS = [["linkedin", "LinkedIn"], ["x", "X"], ["instagram", "Instagram"], ["meta", "Facebook"]];

/** Starts a campaign. During setup it asks only for what the first drafts need. */
export function GoalForm({ client, setup = false }: { client: Pick<Client, "industry">; setup?: boolean }) {
  return (
    <form action={createGoalAction} className="stack">
      {setup ? <input type="hidden" name="from" value="onboarding" /> : null}
      <label className="tiny">What do you want to achieve?<textarea className="input" name="objective" rows={3} required minLength={8} maxLength={1000} placeholder={packFor(client.industry).goalExample} /></label>
      <label className="tiny">Who is it for? (optional)<input className="input" name="audience" maxLength={300} placeholder="Families who live nearby" /></label>
      <fieldset className="choices"><legend className="tiny">Write posts for</legend>
        {PLATFORMS.map(([v, l]) => <label key={v} className="tiny"><input type="checkbox" name="platforms" value={v} defaultChecked={v === (setup ? "instagram" : "linkedin")} /> {l}</label>)}
      </fieldset>
      <fieldset className="choices"><legend className="tiny">Send people to</legend>
        <label className="tiny"><input type="radio" name="destination" value="form" defaultChecked /> My enquiry page</label>
        <label className="tiny"><input type="radio" name="destination" value="url" /> This address</label>
        <label className="tiny"><input type="radio" name="destination" value="" /> Nowhere</label>
        <input className="input" name="destination_url" inputMode="url" maxLength={1000} placeholder="https://example.com/offer" aria-label="Address to send people to" />
      </fieldset>
      <p className="tiny faint">Each post gets its own link, so you can see which one brought a lead. Instagram captions cannot hold links; there, people use the link in your profile.</p>
      {setup ? null : (
        <>
          <div className="row" style={{ gap: 10, alignItems: "end" }}>
            <label className="tiny" style={{ flex: 1 }}>Days<input className="input" type="number" name="days" min={1} max={60} defaultValue={7} /></label>
            <label className="tiny" style={{ flex: 1 }}>Most to spend on AI (USD)<input className="input" type="number" name="budget" min={1} max={500} defaultValue={25} /></label>
          </div>
          <details><summary className="tiny">More options</summary>
            <div className="stack" style={{ paddingTop: 10 }}>
              <label className="tiny">Tone for this campaign<input className="input" name="tone" maxLength={300} placeholder="A bit more playful than usual" /></label>
              <label className="tiny">Words to avoid, with commas between<input className="input" name="banned" maxLength={500} /></label>
              <label className="tiny">What counts as success<input className="input" name="kpi" maxLength={200} placeholder="50 visits" /></label>
            </div>
          </details>
        </>
      )}
      <button className="btn btn-primary" type="submit">{setup ? "Write my first posts" : "Start campaign"}</button>
    </form>
  );
}
