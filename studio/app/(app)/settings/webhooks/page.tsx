import { redirect } from "next/navigation";

import { requireUser } from "@/lib/auth";
import { fmtTime } from "@/lib/format";
import { resolveClient } from "@/lib/queries";
import { can } from "@/lib/rbac";
import { deleteEndpointAction, pingEndpointAction, toggleEndpointAction } from "@/lib/webhooks/actions";
import { listEndpoints, recentDeliveries } from "@/lib/webhooks/service";
import { EndpointForm } from "./endpoint-form";

export const dynamic = "force-dynamic";

export default async function WebhooksPage() {
  const user = await requireUser();
  if (!can(user.role, "manage_keys")) redirect("/settings");
  const client = await resolveClient(user);
  const [endpoints, deliveries] = await Promise.all([listEndpoints(client.id), recentDeliveries(client.id)]);
  return (
    <>
      <div className="page-head animate-in delay-75">
        <div><h1>Webhooks</h1><p>Get a signed POST when runs finish or an agent needs approval. Verify <code>X-Webhook-Signature</code> (HMAC-SHA256 of <code>timestamp.body</code>); dedupe on the event <code>id</code>. Spec: <a href="/api/public/v1/openapi">/api/public/v1/openapi</a>.</p></div>
      </div>
      <div className="grid grid-2" style={{ alignItems: "start" }}>
        <section className="card">
          <div className="card-head"><h3>Endpoints</h3></div>
          <EndpointForm />
          <ul className="stack card-pad">
            {endpoints.map((e) => (
              <li key={e.id} className="stack">
                <span className="tiny"><code>{e.url}</code> {e.enabled ? null : <span className="badge badge-warn">disabled</span>}<br /><span className="faint">{e.events.join(", ")}</span></span>
                <span className="row" style={{ gap: 6 }}>
                  <form action={pingEndpointAction}><input type="hidden" name="id" value={e.id} /><button className="btn btn-ghost" type="submit">Send test</button></form>
                  <form action={toggleEndpointAction}><input type="hidden" name="id" value={e.id} /><input type="hidden" name="enable" value={e.enabled ? "0" : "1"} /><button className="btn btn-ghost" type="submit">{e.enabled ? "Disable" : "Enable"}</button></form>
                  <form action={deleteEndpointAction}><input type="hidden" name="id" value={e.id} /><button className="btn btn-ghost" type="submit">Delete</button></form>
                </span>
              </li>
            ))}
            {endpoints.length === 0 ? <li className="tiny faint">No endpoints yet.</li> : null}
          </ul>
        </section>
        <section className="card">
          <div className="card-head"><h3>Recent deliveries</h3></div>
          <ul className="stack card-pad">
            {deliveries.map((d) => (
              <li key={d.id} className="tiny"><code>{d.event_type}</code> <span className={`badge ${d.status === "delivered" ? "badge-ok" : d.status === "failed" ? "badge-danger" : "badge-warn"}`}>{d.status}</span> <span className="faint">attempts {d.attempts}{d.last_status ? ` · HTTP ${d.last_status}` : ""}{d.last_error ? ` · ${d.last_error}` : ""} · {fmtTime(d.created_at, client)}</span></li>
            ))}
            {deliveries.length === 0 ? <li className="tiny faint">Nothing sent yet.</li> : null}
          </ul>
        </section>
      </div>
    </>
  );
}
