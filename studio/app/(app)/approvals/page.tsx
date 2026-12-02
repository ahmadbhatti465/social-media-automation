import Link from "next/link";

import { batchApproveAction, ideateAction } from "@/lib/actions";
import { requireUser } from "@/lib/auth";
import { titleCase } from "@/lib/format";
import { listContent, resolveClient } from "@/lib/queries";

import { ApprovalCard } from "../components/approval-card";
import { ApprovalHotkeys } from "./components/approval-hotkeys";

export const dynamic = "force-dynamic";

const FILTERS = [
  { key: "pending", label: "Pending", statuses: ["pending_approval"] },
  { key: "draft", label: "Needs work", statuses: ["draft", "rejected"] },
  { key: "scheduled", label: "Scheduled", statuses: ["approved", "scheduled"] },
  { key: "published", label: "Published", statuses: ["published"] },
  { key: "all", label: "All", statuses: null },
] as const;

export default async function ApprovalsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const user = await requireUser();
  const client = await resolveClient(user);
  const sp = await searchParams;
  const filter = FILTERS.find((f) => f.key === (sp.filter || "pending")) ?? FILTERS[0];

  const items = await listContent(
    client.id,
    filter.statuses ? [...filter.statuses] : null,
    60,
  );

  const all = await listContent(client.id, ["pending_approval"], 100);
  const approvable = all.filter((i) => i.compliance_jsonb?.passed);

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Approvals</h1>
          <p>
            {all.length
              ? `${all.length} waiting · ${approvable.length} cleared by the compliance gate`
              : "The queue is clear."}
          </p>
        </div>
        <div className="actions">
          <form action={ideateAction}>
            <input type="hidden" name="client_id" value={client.id} />
            <input type="hidden" name="count" value="3" />
            <button className="btn" type="submit">
              Draft 3 ideas
            </button>
          </form>
          {approvable.length > 1 ? (
            <form action={batchApproveAction}>
              <input type="hidden" name="client_id" value={client.id} />
              <input type="hidden" name="ids" value={approvable.map((i) => i.id).join(",")} />
              <button className="btn btn-primary" type="submit">
                Approve all {approvable.length}
              </button>
            </form>
          ) : null}
        </div>
      </div>

      {sp.approved ? (
        <div className="notice notice-ok toast">Approved. Your presence was required.</div>
      ) : null}
      {sp.rejected ? (
        <div className="notice notice-warn toast">Rejected — the note goes back to the writer.</div>
      ) : null}
      {sp.batch ? (
        <div className="notice notice-ok toast">Approved {sp.batch} items.</div>
      ) : null}
      {sp.ideated ? (
        <div className="notice notice-ok toast">
          New ideas drafted. Open one and generate its media.
        </div>
      ) : null}

      <div className="inline" style={{ marginBottom: 18 }}>
        {FILTERS.map((f) => (
          <Link
            key={f.key}
            href={`/approvals?filter=${f.key}`}
            className={`badge${filter.key === f.key ? " badge-accent" : ""}`}
            style={{ textDecoration: "none" }}
          >
            {f.label}
          </Link>
        ))}
      </div>

      {items.length === 0 ? (
        <div className="card empty">
          <h3>Nothing here</h3>
          <p>
            Draft a few ideas, or wait for the scheduled content engine to fill the queue.
          </p>
        </div>
      ) : (
        <div className="grid grid-3">
          {items.map((item) => (
            <ApprovalCard key={item.id} item={item} />
          ))}
        </div>
      )}

      <ApprovalHotkeys clientId={client.id} items={items} />

      <p className="tiny faint" style={{ marginTop: 24 }}>
        Filter: {titleCase(filter.label)} · Nothing publishes without approval.
      </p>
    </>
  );
}
