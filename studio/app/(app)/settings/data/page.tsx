import { redirect } from "next/navigation";

import { requireUser } from "@/lib/auth";
import { resolveClient } from "@/lib/queries";
import { can } from "@/lib/rbac";
import { deleteWorkspaceAction } from "@/lib/webhooks/actions";

export const dynamic = "force-dynamic";

export default async function DataPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const user = await requireUser();
  if (!can(user.role, "view_audit")) redirect("/settings");
  const client = await resolveClient(user);
  const sp = await searchParams;
  return (
    <>
      <div className="page-head animate-in delay-75"><div><h1>Data &amp; privacy</h1><p>Export everything we hold for this workspace, or delete it permanently.</p></div></div>
      {sp.error ? <div className="notice notice-danger" role="alert">{sp.error}</div> : null}
      <section className="card"><div className="card-head"><h3>Export</h3></div>
        <div className="card-pad stack"><p className="tiny">A JSON file with members, agents, runs and steps, approvals, policies, usage and the audit log. Secrets (password hashes, API key hashes, tokens, signing secrets) are never included.</p>
          <a className="btn" href="/api/export" download>Download export</a></div></section>
      {can(user.role, "manage_billing") ? (
        <section className="card" style={{ marginTop: 16 }}><div className="card-head"><h3>Delete workspace</h3></div>
          <form action={deleteWorkspaceAction} className="card-pad stack">
            <p className="tiny">This permanently deletes the workspace, its members&apos; logins, agents, runs, keys and history. It cannot be undone. Download an export first. Cancel any paid subscription before deleting.</p>
            <input className="input" name="confirm" placeholder={`Type “${client.name}” to confirm`} autoComplete="off" required />
            <button className="btn btn-ghost" type="submit">Delete this workspace permanently</button>
          </form></section>
      ) : null}
    </>
  );
}
