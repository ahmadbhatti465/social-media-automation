"use client";

import { useActionState, useState } from "react";

import type { Decision } from "@/lib/approval-links";
import { decide } from "./actions";

const START: Decision = { done: 0, error: "" };

export function Answer({ token, post, version, label }: { token: string; post: string; version: string; label: string }) {
  const [state, action, busy] = useActionState(decide, START);
  const [asking, setAsking] = useState(false);
  const field = `note-${post}`;
  return (
    <div className="stack">
      {state.error ? <p className="notice notice-danger" role="alert">{state.error}</p> : null}
      {asking ? (
        <form action={action} className="stack">
          <input type="hidden" name="token" value={token} /><input type="hidden" name="post" value={post} />
          <label className="label" htmlFor={field}>What should be different?</label>
          <textarea id={field} className="input" name="note" rows={3} minLength={4} maxLength={600} required autoFocus dir="auto" />
          <div className="review-buttons">
            <button className="btn btn-primary btn-lg" name="op" value="change" disabled={busy}>{busy ? "Sending" : "Send"}</button>
            <button className="btn btn-lg" type="button" onClick={() => setAsking(false)}>Back</button>
          </div>
        </form>
      ) : (
        <form action={action} className="review-buttons">
          <input type="hidden" name="token" value={token} /><input type="hidden" name="seen" value={`${post}:${version}`} />
          <button className="btn btn-primary btn-lg" name="op" value="approve" disabled={busy} aria-label={`Approve ${label}`}>{busy ? "Saving" : "Approve"}</button>
          <button className="btn btn-lg" type="button" onClick={() => setAsking(true)} aria-label={`Ask for a change to ${label}`}>Ask for a change</button>
        </form>
      )}
    </div>
  );
}

export function ApproveAll({ token, seen }: { token: string; seen: string[] }) {
  const [state, action, busy] = useActionState(decide, START);
  const [sure, setSure] = useState(false);
  return (
    <form action={action} className="review-all">
      {state.error ? <p className="notice notice-danger" role="alert">{state.error}</p> : null}
      <input type="hidden" name="token" value={token} />
      {seen.map((s) => <input key={s} type="hidden" name="seen" value={s} />)}
      {sure ? (
        <div className="review-buttons">
          <button className="btn btn-primary btn-lg" name="op" value="approve" disabled={busy}>{busy ? "Saving" : `Yes, approve all ${seen.length}`}</button>
          <button className="btn btn-lg" type="button" onClick={() => setSure(false)}>Back</button>
        </div>
      ) : <button className="btn btn-lg btn-block" type="button" onClick={() => setSure(true)}>Approve all {seen.length} posts</button>}
    </form>
  );
}
