"use client";

import { useEffect, useState } from "react";

import { switchWorkspaceAction } from "@/lib/workspace-actions";
import { Icon } from "./icons";

export interface SwitchItem { id: string; name: string }

const chosen = () => document.cookie.split("; ").find((c) => c.startsWith("rea_workspace="))?.slice(14).split(".")[0] ?? "";

/** The menu for changing client. */
export function WorkspaceSwitch({ current, items }: { current: SwitchItem; items: SwitchItem[] }) {
  return (
    <details className="ws-switch">
      <summary><span className="ws-name">{current.name}</span><Icon name="chevron-right" size={14} /></summary>
      <form action={switchWorkspaceAction} className="ws-list">
        <input type="hidden" name="next" value="/" />
        {items.filter((w) => w.id !== current.id).map((w) => <button key={w.id} type="submit" name="to" value={w.id}>{w.name}</button>)}
      </form>
    </details>
  );
}

/**
 * A second tab may have moved on to another client. Anything saved from this one
 * would then land in the wrong place, so it stops working until somebody chooses.
 * `seen` is the choice this page was made for.
 */
export function StaleTab({ seen, current }: { seen: string; current: SwitchItem }) {
  const [stale, setStale] = useState(false);
  useEffect(() => {
    const moved = () => chosen() !== seen;
    const look = () => setStale(moved());
    const guard = (e: Event) => {
      if (!moved() || (e.target as Element | null)?.closest?.("[data-stale-ok]")) return;
      e.preventDefault(); e.stopImmediatePropagation(); setStale(true);
    };
    look();
    window.addEventListener("focus", look);
    document.addEventListener("visibilitychange", look);
    for (const t of ["submit", "click"]) document.addEventListener(t, guard, true);
    return () => {
      window.removeEventListener("focus", look);
      document.removeEventListener("visibilitychange", look);
      for (const t of ["submit", "click"]) document.removeEventListener(t, guard, true);
    };
  }, [seen]);
  if (!stale) return null;
  return (
    <div className="cmdk-overlay" role="alertdialog" aria-modal="true" aria-labelledby="stale-title" data-stale-ok>
      <div className="card card-pad stack stale-tab">
        <h2 id="stale-title">You opened another client in a different tab</h2>
        <p>This tab still shows <strong>{current.name}</strong>. Which client do you want to work on here?</p>
        <form action={switchWorkspaceAction} className="row controls">
          <input type="hidden" name="to" value={current.id} /><input type="hidden" name="next" value="/" />
          <button className="btn btn-primary" type="submit" autoFocus>Go back to {current.name}</button>
          <button className="btn" type="button" onClick={() => window.location.assign("/")}>Open the other client</button>
        </form>
      </div>
    </div>
  );
}
