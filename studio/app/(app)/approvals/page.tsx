import Link from "next/link";

import { batchApproveAction, ideateAction } from "@/lib/actions";
import { requireUser } from "@/lib/auth";
import { titleCase } from "@/lib/format";
import { listContent, resolveClient } from "@/lib/queries";

import { ApprovalCard } from "../components/approval-card";
import { ApprovalHotkeys } from "./components/approval-hotkeys";
import { Icon } from "../components/icons";
import { EmptyState } from "../components/empty-state";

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
      <div className="page-head animate-in delay-75">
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
              <Icon name="sparkles" />
              Draft 3 ideas
            </button>
          </form>
          {approvable.length > 1 ? (
            <form action={batchApproveAction}>
              <input type="hidden" name="client_id" value={client.id} />
              <input type="hidden" name="ids" value={approvable.map((i) => i.id).join(",")} />
              <button className="btn btn-primary" type="submit">
                <Icon name="check" />
                Approve all {approvable.length}
              </button>
            </form>
          ) : null}
        </div>
      </div>

      <nav className="tabs animate-in delay-150" aria-label="Filter the queue">
        {FILTERS.map((f) => (
          <Link
            key={f.key}
            href={`/approvals?filter=${f.key}`}
            className={`tab${filter.key === f.key ? " active" : ""}`}
            aria-current={filter.key === f.key ? "page" : undefined}
          >
            {f.label}
          </Link>
        ))}
      </nav>

      {items.length === 0 ? (
        <EmptyState icon="approvals" title="Nothing here" className="animate-in delay-225">Draft a few ideas, or wait for the scheduled content engine to fill the queue.</EmptyState>
      ) : (
        <div className="grid grid-3 stagger">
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
