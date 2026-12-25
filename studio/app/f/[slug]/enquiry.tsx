"use client";

import { useActionState } from "react";

import { sendEnquiry, type FormState } from "./actions";

const START: FormState = { sent: false, error: "", values: {}, agreed: [] };

export function Enquiry({ slug, link, texts: t, channels, privacyUrl }: { slug: string; link: string; texts: Record<string, string>; channels: string[]; privacyUrl: string }) {
  const [state, action, busy] = useActionState(sendEnquiry, START);
  if (state.sent) return <div role="status"><h1>{t.thanks_title}</h1><p className="muted">{t.thanks}</p></div>;
  const v = state.values;
  return (
    <form action={action} className="stack">
      <div><h1>{t.title}</h1><p className="muted">{t.intro}</p></div>
      {state.error ? <div className="notice notice-danger" role="alert">{state.error}</div> : null}
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="l" value={link} />
      <div className="enquiry-trap" aria-hidden="true"><label>Company website<input name="company_website" tabIndex={-1} autoComplete="off" /></label></div>
      <label className="label">{t.name}<input className="input" name="name" autoComplete="name" maxLength={120} required defaultValue={v.name} /></label>
      <label className="label">{t.email}<input className="input" name="email" type="email" autoComplete="email" maxLength={254} dir="ltr" defaultValue={v.email} /></label>
      <label className="label">{t.phone}<input className="input" name="phone" type="tel" autoComplete="tel" maxLength={40} dir="ltr" defaultValue={v.phone} /></label>
      <label className="label">{t.message}<textarea className="input" name="message" rows={4} maxLength={2000} defaultValue={v.message} /></label>
      <p className="tiny faint">{t.sensitive}</p>
      {channels.map((c) => (
        <label key={c} className="enquiry-agree small"><input type="checkbox" name="agree" value={c} defaultChecked={state.agreed.includes(c)} /><span>{t[`${c}_consent`]}</span></label>
      ))}
      <button className="btn btn-primary btn-lg" type="submit" disabled={busy}>{t.send}</button>
      {privacyUrl ? <p className="tiny"><a href={privacyUrl} target="_blank" rel="noopener noreferrer">{t.privacy}</a></p> : null}
    </form>
  );
}
