"use client";

import { useActionState, useState } from "react";

import { savePlanAction, type PlanState } from "@/lib/plan-actions";

const CHANNELS = [["linkedin", "LinkedIn"], ["x", "X"], ["instagram", "Instagram"], ["meta", "Facebook"]] as const;

interface Props {
  plan: { posts_per_month: number; platforms: string[]; objective: string; audience: string; themes: string[]; destination: string; budget_usd: number } | null;
  auto: boolean; example: string; thisMonth: string; nextMonth: string; canStartNow: boolean; startNow: boolean;
}

export function PlanForm({ plan, auto, example, thisMonth, nextMonth, canStartNow, startNow }: Props) {
  const [state, action, busy] = useActionState<PlanState, FormData>(savePlanAction, {});
  const web = plan && plan.destination && plan.destination !== "form" ? plan.destination : "";
  // Kept here because React clears a form after it is sent, also when something was wrong.
  const [v, setV] = useState({
    posts: String(plan?.posts_per_month ?? 12), platforms: plan?.platforms ?? ["instagram", "meta"], objective: plan?.objective ?? "", audience: plan?.audience ?? "",
    themes: plan?.themes.join("\n") ?? "", destination: web ? "url" : plan ? plan.destination : "form", url: web, budget: String(plan?.budget_usd ?? 25),
    start: startNow && canStartNow ? "now" : "next", auto,
  });
  const text = (k: "posts" | "objective" | "audience" | "themes" | "url" | "budget") => ({ value: v[k], onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setV({ ...v, [k]: e.target.value }) });
  return (
    <form action={action} className="card-pad stack">
      {state.error ? <div className="notice notice-danger" role="alert">{state.error}</div> : null}
      <div className="form-row">
        <label className="label">Posts a month, over all channels<input className="input" name="posts" type="number" min={1} max={30} required list="plan-sizes" {...text("posts")} /></label>
        <label className="label">Most to spend on AI each month, in US dollars<input className="input" name="budget" type="number" min={1} max={500} required {...text("budget")} /></label>
      </div>
      <datalist id="plan-sizes"><option value="12" /><option value="20" /></datalist>
      <fieldset className="choices"><legend className="label">Channels</legend>
        {CHANNELS.map(([id, label]) => <label key={id}><input type="checkbox" name="platforms" value={id} checked={v.platforms.includes(id)}
          onChange={(e) => setV({ ...v, platforms: e.target.checked ? [...v.platforms, id] : v.platforms.filter((p) => p !== id) })} /> {label}</label>)}
      </fieldset>
      <label className="label">What should the posts achieve?<textarea className="input" name="objective" rows={3} required minLength={8} maxLength={1000} placeholder={example} {...text("objective")} /></label>
      <label className="label">Who are they for? (optional)<input className="input" name="audience" maxLength={300} {...text("audience")} /></label>
      <label className="label">Subjects to cover, one on each line (optional)<textarea className="input" name="themes" rows={4} {...text("themes")} /></label>
      <fieldset className="choices"><legend className="label">Send people to</legend>
        {([["form", "The enquiry page"], ["url", "This address"], ["", "Nowhere"]] as const).map(([id, label]) => <label key={id}><input type="radio" name="destination" value={id} checked={v.destination === id} onChange={() => setV({ ...v, destination: id })} /> {label}</label>)}
        {v.destination === "url" ? <input className="input" name="destination_url" inputMode="url" maxLength={1000} required placeholder="https://example.com/offer" aria-label="Address to send people to" {...text("url")} /> : null}
      </fieldset>
      <fieldset className="choices"><legend className="label">First month</legend>
        <label><input type="radio" name="start" value="next" checked={v.start === "next"} onChange={() => setV({ ...v, start: "next" })} /> {nextMonth}</label>
        {canStartNow ? <label><input type="radio" name="start" value="now" checked={v.start === "now"} onChange={() => setV({ ...v, start: "now" })} /> The rest of {thisMonth}, with fewer posts</label> : null}
      </fieldset>
      <label><input type="checkbox" name="auto" checked={v.auto} onChange={(e) => setV({ ...v, auto: e.target.checked })} /> Write each month by itself, a week early</label>
      <div><button className="btn btn-primary" type="submit" disabled={busy}>{busy ? "Saving" : "Save plan"}</button></div>
    </form>
  );
}
