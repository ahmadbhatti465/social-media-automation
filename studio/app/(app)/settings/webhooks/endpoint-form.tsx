"use client";

import { useActionState } from "react";

import { createEndpointAction, type EndpointFormState } from "@/lib/webhooks/actions";

const EVENTS = ["run.created", "run.completed", "approval.requested", "approval.decided"];

export function EndpointForm() {
  const [state, action, pending] = useActionState<EndpointFormState, FormData>(createEndpointAction, {});
  return (
    <form action={action} className="card-pad stack">
      <input className="input" type="url" name="url" placeholder="https://example.com/hooks/agents" required />
      <input className="input" name="description" placeholder="Description (optional)" maxLength={200} />
      <div className="row" style={{ flexWrap: "wrap", gap: 12 }}>
        {EVENTS.map((e) => <label key={e} className="tiny"><input type="checkbox" name="events" value={e} defaultChecked /> {e}</label>)}
      </div>
      <button className="btn btn-primary" type="submit" disabled={pending}>{pending ? "Adding…" : "Add endpoint"}</button>
      {state.error ? <p className="tiny danger-text" role="alert">{state.error}</p> : null}
      {state.secret ? <div className="card-pad"><p className="tiny">Signing secret — copy it now, it won&apos;t be shown again:</p><code style={{ wordBreak: "break-all" }}>{state.secret}</code></div> : null}
    </form>
  );
}
