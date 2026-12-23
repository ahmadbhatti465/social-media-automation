import Link from "next/link";

import { fmtDateTime } from "@/lib/format";
import { queueOverview } from "@/lib/ops/queues";
import { queueJobAction, queuePauseAction } from "@/lib/platform/actions";
import { requireOperator } from "@/lib/platform/guard";
import { Notice } from "../notice";

export const dynamic = "force-dynamic";

const age = (ms: number) => (ms < 90_000 ? `${Math.round(ms / 1000)}s` : ms < 5_400_000 ? `${Math.round(ms / 60_000)} min` : `${Math.round(ms / 3_600_000)} h`);

export default async function QueuesPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const op = await requireOperator();
  const o = await queueOverview();
  return (
    <>
      <div className="page-head"><div><h1>Queues</h1><p>Background work across all workspaces. Reload to update.</p></div></div>
      <Notice sp={await searchParams} />
      {!o.ok ? <div className="notice notice-danger" role="alert">Redis can&apos;t be reached, so nothing is being processed. {o.error}</div> : o.queues.map((q) => (
        <section key={q.name} className="card" style={{ marginBottom: 16 }}>
          <div className="card-head row" style={{ justifyContent: "space-between" }}>
            <h3>{q.label} {q.paused ? <span className="badge badge-warn">paused</span> : null} {q.workers === 0 ? <span className="badge badge-danger">no worker running</span> : null}</h3>
            {op.level === "admin" ? <form action={queuePauseAction}><input type="hidden" name="queue" value={q.name} /><input type="hidden" name="pause" value={q.paused ? "0" : "1"} /><button className="btn btn-ghost btn-sm" type="submit">{q.paused ? "Resume" : "Pause for everyone"}</button></form> : null}
          </div>
          <div className="card-pad stack">
            <p>{q.counts.waiting} waiting · {q.counts.active} active · {q.counts.delayed} scheduled · {q.counts.failed} failed{q.workers ? ` · ${q.workers} ${q.workers === 1 ? "worker" : "workers"}` : ""}{q.oldestWaitingMs !== null && q.oldestWaitingMs > 0 ? ` · oldest has waited ${age(q.oldestWaitingMs)}` : ""}</p>
            <p className="tiny faint">{q.note}</p>
            {q.failed.length ? (
              <div className="table-wrap"><table className="table"><thead><tr><th>Failed job</th><th>Reason</th><th>When</th>{op.level === "admin" ? <th><span className="sr-only">Actions</span></th> : null}</tr></thead>
                <tbody>{q.failed.map((j) => (
                  <tr key={j.id}><td className="tiny">{j.clientId ? <Link href={`/admin/workspaces/${j.clientId}`}>workspace</Link> : null} <code>{j.target.slice(0, 8)}</code></td><td className="tiny">{j.reason} <span className="faint">({j.attempts} attempts)</span></td><td className="tiny">{j.failedAt ? fmtDateTime(j.failedAt) : ""}</td>
                    {op.level === "admin" ? <td><form action={queueJobAction} className="row" style={{ gap: 4 }}><input type="hidden" name="queue" value={q.name} /><input type="hidden" name="job" value={j.id} /><button className="btn btn-ghost btn-sm" name="op" value="retry" type="submit">Retry</button><button className="btn btn-ghost btn-sm" name="op" value="remove" type="submit">Remove</button></form></td> : null}</tr>
                ))}</tbody></table></div>
            ) : null}
          </div>
        </section>
      ))}
    </>
  );
}
