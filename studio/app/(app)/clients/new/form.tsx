"use client";

import { useActionState, useState } from "react";

import { addClientAction, switchWorkspaceAction, type AddClientState } from "@/lib/workspace-actions";

interface Option { value: string; label: string }

export function AddClientForm({ industries, countries, languages }: { industries: Option[]; countries: (Option & { language: string })[]; languages: Option[] }) {
  const [state, action, busy] = useActionState<AddClientState, FormData>(addClientAction, {});
  // Kept here because React clears a form after it is sent, also when something was wrong.
  const [v, setV] = useState({ name: "", email: "", industry: "general", country: "", content_language: "", cap: "25" });
  const set = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setV({ ...v, [e.target.name]: e.target.value });

  if (state.id) {
    return (
      <section className="card card-pad stack" role="status">
        <h2>{state.name} is ready</h2>
        {state.link ? <>
          <p className={state.emailed ? undefined : "notice notice-warn"}>{state.emailed ? "We emailed the client an invitation. You can also send them this link yourself." : "The invitation email could not be sent. Send the client this link yourself."} It works for 7 days.</p>
          <input className="input" readOnly value={state.link} aria-label="Invitation link" dir="ltr" onFocus={(e) => e.target.select()} />
        </> : <p>You can invite the client later under Settings, Team. They can approve posts by link without an account.</p>}
        <form action={switchWorkspaceAction}><input type="hidden" name="to" value={state.id} /><input type="hidden" name="next" value="/onboarding" /><button className="btn btn-primary" type="submit">Set up {state.name}</button></form>
      </section>
    );
  }
  return (
    <form action={action} className="card card-pad stack" style={{ maxWidth: 720 }}>
      {state.error ? <div className="notice notice-danger" role="alert">{state.error}</div> : null}
      <div className="form-row">
        <label className="label">Business name<input className="input" name="name" value={v.name} onChange={set} required minLength={2} maxLength={80} autoComplete="off" autoFocus /></label>
        <label className="label">Client&apos;s email, if they want an account<input className="input" name="email" type="email" value={v.email} onChange={set} maxLength={254} autoComplete="off" /></label>
      </div>
      <div className="form-row">
        <label className="label">Line of business<select className="select" name="industry" value={v.industry} onChange={set} required>{industries.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select></label>
        <label className="label">Country<select className="select" name="country" value={v.country} required
          onChange={(e) => setV({ ...v, country: e.target.value, content_language: countries.find((c) => c.value === e.target.value)?.language ?? v.content_language })}>
          <option value="" disabled>Choose</option>{countries.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select></label>
      </div>
      <div className="form-row">
        <label className="label">Language of the posts<select className="select" name="content_language" value={v.content_language} onChange={set} required><option value="" disabled>Choose</option>{languages.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select></label>
        <label className="label">AI limit each month, in US dollars<input className="input" name="cap" type="number" min={1} max={10000} step={1} value={v.cap} onChange={set} required /></label>
      </div>
      <p className="tiny faint">New posts stop being written when the limit is reached. Approved posts still go out.</p>
      <div><button className="btn btn-primary" type="submit" disabled={busy}>{busy ? "Adding" : "Add client"}</button></div>
    </form>
  );
}
