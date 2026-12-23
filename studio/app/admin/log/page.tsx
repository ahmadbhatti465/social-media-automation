import Link from "next/link";

import { fmtDateTime } from "@/lib/format";
import { listPlatformAudit } from "@/lib/platform/admin";
import { requireOperator } from "@/lib/platform/guard";

export const dynamic = "force-dynamic";

export default async function LogPage() {
  await requireOperator();
  const rows = await listPlatformAudit();
  return (
    <>
      <div className="page-head"><div><h1>Operator log</h1><p>What platform staff did. The app can add to it but not change it.</p></div></div>
      <section className="card"><ul className="stack card-pad tiny">
        {rows.map((r) => (
          <li key={r.id}><code>{r.action}</code> {r.client_name && r.client_id ? <Link href={`/admin/workspaces/${r.client_id}`}>{r.client_name}</Link> : r.target} <span className="faint">· {r.admin_email} · {fmtDateTime(r.created_at)}{typeof r.meta.reason === "string" ? ` · ${r.meta.reason}` : ""}</span></li>
        ))}
        {!rows.length ? <li className="faint">Nothing yet.</li> : null}
      </ul></section>
    </>
  );
}
