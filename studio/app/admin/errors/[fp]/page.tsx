import Link from "next/link";
import { notFound } from "next/navigation";

import { fmtDateTime } from "@/lib/format";
import { getErrorGroup } from "@/lib/ops/errors";
import { requireOperator } from "@/lib/platform/guard";

export const dynamic = "force-dynamic";

export default async function ErrorPage({ params }: { params: Promise<{ fp: string }> }) {
  await requireOperator();
  const data = await getErrorGroup((await params).fp);
  if (!data) notFound();
  const { group: g, events } = data;
  return (
    <>
      <div className="page-head"><div><h1>{g.name}</h1><p>{g.message}</p>
        <p className="tiny faint">{g.source} · {g.location} · {g.occurrences} times · first {fmtDateTime(g.first_seen)} · last {fmtDateTime(g.last_seen)}{g.release ? ` · release ${g.release}` : ""} · {g.status}</p></div></div>
      <section className="card"><div className="card-head"><h3>Stack trace, most recent</h3></div><pre className="card-pad tiny" style={{ whiteSpace: "pre-wrap", overflowX: "auto" }}>{g.stack || "(none)"}</pre></section>
      <section className="card" style={{ marginTop: 16 }}><div className="card-head"><h3>Latest occurrences</h3></div>
        <ul className="stack card-pad tiny">{events.map((e) => (
          <li key={e.id}>{fmtDateTime(e.created_at)} {e.client_id ? <Link href={`/admin/workspaces/${e.client_id}`}>{e.client_name}</Link> : null} <span className="faint">{Object.entries(e.context).map(([k, v]) => `${k}: ${String(v)}`).join(" · ")}</span></li>
        ))}</ul></section>
    </>
  );
}
