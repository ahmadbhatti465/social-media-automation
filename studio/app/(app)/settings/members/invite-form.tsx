"use client";

import { useActionState } from "react";

import { inviteMemberAction, type InviteFormState } from "@/lib/access-actions";

export function InviteForm({ roles }: { roles: string[] }) {
  const [state, action, pending] = useActionState<InviteFormState, FormData>(inviteMemberAction, {});
  return (
    <form action={action} className="card-pad stack">
      <input className="input" type="email" name="email" placeholder="teammate@company.com" required />
      <select className="input" name="role" defaultValue={roles[roles.length - 1]}>
        {roles.map((r) => <option key={r} value={r}>{r}</option>)}
      </select>
      <button className="btn btn-primary" type="submit" disabled={pending}>{pending ? "Sending…" : "Send invite"}</button>
      {state.error ? <p className="tiny danger-text" role="alert">{state.error}</p> : null}
      {state.link ? <p className="tiny">{state.emailed ? "Invite link (also emailed):" : "The email could not be sent. Pass on this invite link yourself:"} <code style={{ wordBreak: "break-all" }}>{state.link}</code></p> : null}
    </form>
  );
}
