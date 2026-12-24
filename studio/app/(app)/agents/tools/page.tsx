import { redirect } from "next/navigation";

import { requireUser } from "@/lib/auth";
import { resolveClient } from "@/lib/queries";
import { can } from "@/lib/rbac";
import { createConnectionAction, createHttpToolAction, deleteHttpToolAction } from "@/lib/runtime/actions";
import { listConnections, listHttpToolRows } from "@/lib/runtime/agents";
import { BUILTIN_TOOL_NAMES } from "@/lib/runtime/tools";

export const dynamic = "force-dynamic";

export default async function ToolsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const user = await requireUser();
  if (!can(user.role, "manage_agents")) redirect("/agents");
  const client = await resolveClient(user);
  const sp = await searchParams;
  const [connections, tools] = await Promise.all([listConnections(client.id), listHttpToolRows(client.id)]);

  return (
    <>
      <div className="page-head animate-in delay-75">
        <div><h1>Tools &amp; connections</h1><p>Give agents access to your APIs. The host, path and credentials are fixed here — the model only supplies arguments.</p></div>
      </div>
      {sp.error ? <div className="notice notice-danger" role="alert">{sp.error}</div> : null}
      {sp.saved ? <div className="notice">Saved.</div> : null}
      <p className="tiny faint row section">Built-in tools: {BUILTIN_TOOL_NAMES.map((n) => <code key={n}>{n}</code>)}</p>

      <div className="grid grid-2" style={{ alignItems: "start" }}>
        <section className="card">
          <div className="card-head"><h3>Connections</h3></div>
          <ul className="stack card-pad">
            {connections.map((c) => <li key={c.id} className="tiny"><strong>{c.name}</strong> <code>{c.base_url}</code> · auth: {c.auth_type}</li>)}
            {connections.length === 0 ? <li className="tiny faint">No connections yet.</li> : null}
          </ul>
          <form action={createConnectionAction} className="card-pad stack">
            <input className="input" name="name" placeholder="Name (e.g. CRM)" required />
            <input className="input" name="base_url" placeholder="https://api.example.com" required />
            <input className="input" name="allowed_hosts" placeholder="Allowed hosts (comma-separated; default: the base URL's host)" />
            <select className="input" name="auth_type" defaultValue="bearer"><option value="none">No auth</option><option value="bearer">Bearer token</option><option value="header">Custom header</option><option value="basic">Basic (user:pass)</option></select>
            <input className="input" name="auth_header" placeholder="Header name (for custom header)" />
            <input className="input" name="secret" type="password" autoComplete="off" placeholder="Secret (stored encrypted, never shown again)" />
            <button className="btn" type="submit">Add connection</button>
          </form>
        </section>

        <section className="card">
          <div className="card-head"><h3>HTTP tools</h3></div>
          <ul className="stack card-pad">
            {tools.map((t) => (
              <li key={t.id} className="row" style={{ justifyContent: "space-between" }}>
                <span className="tiny"><code>{t.name}</code> {t.method} {t.path_template} <span className="badge">{t.risk_tier}</span> · {t.connection}</span>
                <form action={deleteHttpToolAction}><input type="hidden" name="id" value={t.id} /><button className="btn btn-ghost" type="submit">Delete</button></form>
              </li>
            ))}
            {tools.length === 0 ? <li className="tiny faint">No tools yet.</li> : null}
          </ul>
          {connections.length ? (
            <form action={createHttpToolAction} className="card-pad stack">
              <select className="input" name="connection_id" required>{connections.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
              <input className="input" name="name" placeholder="tool_name" pattern="[a-z][a-z0-9_]{1,39}" required />
              <input className="input" name="description" placeholder="What it does (the model reads this)" required />
              <div className="row" style={{ gap: 8 }}>
                <select className="input" name="method" defaultValue="GET"><option>GET</option><option>POST</option><option>PUT</option><option>PATCH</option><option>DELETE</option></select>
                <input className="input" name="path_template" placeholder="/v1/contacts/{id}" required />
              </div>
              <textarea className="input" name="input_schema" rows={4} placeholder={'JSON Schema, e.g. {"type":"object","required":["id"],"properties":{"id":{"type":"string"}},"additionalProperties":false}'} />
              <select className="input" name="risk_tier" defaultValue=""><option value="">Risk: auto (GET = low, others = high)</option><option>LOW</option><option>MEDIUM</option><option>HIGH</option></select>
              <button className="btn" type="submit">Add tool</button>
            </form>
          ) : <p className="card-pad tiny faint">Add a connection first.</p>}
        </section>
      </div>
    </>
  );
}
