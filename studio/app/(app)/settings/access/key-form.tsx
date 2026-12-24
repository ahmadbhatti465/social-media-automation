"use client";

import { useActionState } from "react";

import { createApiKeyAction, type KeyFormState } from "@/lib/access-actions";

const SCOPES = ["read", "write", "approve", "agents:run", "usage:read"];

export function KeyForm() {
  const [state, action, pending] = useActionState<KeyFormState, FormData>(createApiKeyAction, {});
  return (
    <form action={action} className="card-pad stack">
      <input className="input" name="name" placeholder="Key name (e.g. Zapier production)" required />
      <div className="row" style={{ flexWrap: "wrap", gap: 12 }}>
        {SCOPES.map((s) => (
          <label key={s} className="tiny">
            <input type="checkbox" name="scopes" value={s} defaultChecked={s === "read"} /> {s}
          </label>
        ))}
      </div>
      <button className="btn btn-primary" type="submit" disabled={pending}>
        {pending ? "Creating…" : "Create key"}
      </button>
      {state.error ? <p className="tiny danger-text" role="alert">{state.error}</p> : null}
      {state.key ? (
        <div className="card-pad">
          <p className="tiny">Copy this key now — it will not be shown again.</p>
          <code style={{ wordBreak: "break-all" }}>{state.key}</code>
        </div>
      ) : null}
    </form>
  );
}
