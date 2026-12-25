import { redirect } from "next/navigation";

import { revokeApiKeyAction } from "@/lib/access-actions";
import { requireUser } from "@/lib/auth";
import { fmtTime } from "@/lib/format";
import { resolveClient } from "@/lib/queries";
import { can } from "@/lib/rbac";
import { withTenant } from "@/lib/tenant";
import { KeyForm } from "./key-form";

export const dynamic = "force-dynamic";

interface KeyRow { id: string; name: string; prefix: string; scopes: string[]; last_used_at: string | null; revoked_at: string | null; created_at: string }
interface AuditRow { id: string; actor_type: string; actor_id: string; action: string; target: string; created_at: string }

export default async function AccessPage() {
  const user = await requireUser();
  if (!can(user.role, "manage_keys")) redirect("/settings");
  const client = await resolveClient(user);
  const { keys, events } = await withTenant(client.id, async (db) => ({
    keys: (await db.query<KeyRow>(`SELECT id,name,prefix,scopes,last_used_at,revoked_at,created_at FROM api_keys WHERE client_id=$1 ORDER BY created_at DESC`, [client.id])).rows,
    events: (await db.query<AuditRow>(`SELECT id,actor_type,actor_id,action,target,created_at FROM audit_log WHERE client_id=$1 ORDER BY id DESC LIMIT 100`, [client.id])).rows,
  }));

  return (
    <>
      <div className="page-head animate-in delay-75">
        <div>
          <h1>Access &amp; audit</h1>
          <p>Per-workspace API keys and a tamper-resistant record of who did what.</p>
        </div>
      </div>
      <div className="grid grid-2" style={{ alignItems: "start" }}>
        <section className="card">
          <div className="card-head"><h3>API keys</h3></div>
          <KeyForm />
          <ul className="stack card-pad">
            {keys.map((k) => (
              <li key={k.id} className="row" style={{ justifyContent: "space-between" }}>
                <span>
                  <strong>{k.name}</strong> <code>gk_{k.prefix}…</code>
                  <small className="tiny faint"> {k.scopes.join(", ")} · {k.last_used_at ? `used ${fmtTime(k.last_used_at, client)}` : "never used"}</small>
                </span>
                {k.revoked_at ? <span className="badge">revoked</span> : (
                  <form action={revokeApiKeyAction}><input type="hidden" name="id" value={k.id} /><button className="btn btn-ghost" type="submit">Revoke</button></form>
                )}
              </li>
            ))}
            {keys.length === 0 ? <li className="tiny faint">No keys yet.</li> : null}
          </ul>
        </section>
        <section className="card">
          <div className="card-head"><h3>Audit log</h3></div>
          <ul className="stack card-pad">
            {events.map((e) => (
              <li key={e.id} className="tiny">
                <code>{e.action}</code> {e.target ? <span>{e.target} </span> : null}
                <span className="faint">· {e.actor_type} · {fmtTime(e.created_at, client)}</span>
              </li>
            ))}
            {events.length === 0 ? <li className="tiny faint">No events yet.</li> : null}
          </ul>
        </section>
      </div>
    </>
  );
}
