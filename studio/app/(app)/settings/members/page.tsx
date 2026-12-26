import { redirect } from "next/navigation";

import { changeRoleAction, removeMemberAction, revokeInviteAction } from "@/lib/access-actions";
import { requireUser } from "@/lib/auth";
import { fmtDate, relative } from "@/lib/format";
import { listMembers, needsOwner } from "@/lib/members";
import { resolveClient } from "@/lib/queries";
import { assignableRoles, can, roleRank } from "@/lib/rbac";
import { InviteForm } from "./invite-form";

export const dynamic = "force-dynamic";

export default async function MembersPage() {
  const user = await requireUser();
  if (!can(user.role, "manage_members")) redirect("/settings");
  const client = await resolveClient(user);
  const { members, invites } = await listMembers(client.id);
  const roles = assignableRoles(user.role);
  const inviteAs = (await needsOwner(client.id)) ? ["owner", ...roles] : roles;

  return (
    <>
      <div className="page-head animate-in delay-75">
        <div><h1>Team</h1><p>Invite teammates and control who can view, edit, approve or administer.</p></div>
      </div>
      <div className="grid grid-2" style={{ alignItems: "start" }}>
        <section className="card">
          <div className="card-head"><h3>Members</h3></div>
          <ul className="stack card-pad">
            {members.map((m) => {
              const editable = m.user_id !== user.id && roleRank(m.role) < roleRank(user.role);
              return (
                <li key={m.user_id} className="row" style={{ justifyContent: "space-between", gap: 8 }}>
                  <span><strong>{m.name || m.email}</strong> <small className="tiny faint" style={{ display: "block" }}>{m.email} · {m.last_login_at ? `seen ${relative(m.last_login_at, client)}` : "never signed in"}</small></span>
                  {editable ? (
                    <span className="row controls">
                      <form action={changeRoleAction} className="row controls">
                        <input type="hidden" name="user_id" value={m.user_id} />
                        <select className="input" name="role" defaultValue={m.role}>{roles.map((r) => <option key={r} value={r}>{r}</option>)}</select>
                        <button className="btn btn-ghost" type="submit">Save</button>
                      </form>
                      <form action={removeMemberAction}><input type="hidden" name="user_id" value={m.user_id} /><button className="btn btn-ghost" type="submit">Remove</button></form>
                    </span>
                  ) : <span className="badge">{m.role}</span>}
                </li>
              );
            })}
          </ul>
        </section>
        <section className="card">
          <div className="card-head"><h3>Invite</h3></div>
          {inviteAs[0] === "owner" ? <p className="tiny card-pad" style={{ paddingBottom: 0 }}>This workspace has no owner yet. Invite the client as owner.</p> : null}
          <InviteForm roles={inviteAs} />
          {invites.length ? <ul className="stack card-pad">
            {invites.map((i) => (
              <li key={i.id} className="row" style={{ justifyContent: "space-between" }}>
                <span className="tiny">{i.email} · {i.role} · until {fmtDate(i.expires_at, client)}</span>
                <form action={revokeInviteAction}><input type="hidden" name="id" value={i.id} /><button className="btn btn-ghost" type="submit">Revoke</button></form>
              </li>
            ))}
          </ul> : null}
        </section>
      </div>
    </>
  );
}
