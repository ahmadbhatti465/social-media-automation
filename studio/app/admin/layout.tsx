import Link from "next/link";

import { requireOperator } from "@/lib/platform/guard";

export const dynamic = "force-dynamic";
export const metadata = { title: "Platform admin", robots: { index: false } };

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const op = await requireOperator(); // each page checks again: layouts don't re-run on every navigation
  return (
    <main className="main">
      <div className="content">
        <nav className="row" aria-label="Platform admin" style={{ gap: 8, marginBottom: 20, flexWrap: "wrap" }}>
          <strong>Platform admin</strong>
          <Link className="btn btn-ghost btn-sm" href="/admin">Workspaces</Link>
          <Link className="btn btn-ghost btn-sm" href="/admin/errors">Errors</Link>
          <Link className="btn btn-ghost btn-sm" href="/admin/queues">Queues</Link>
          <Link className="btn btn-ghost btn-sm" href="/admin/log">Operator log</Link>
          <span className="tiny faint" style={{ marginLeft: "auto" }}>{op.email} · {op.level}</span>
          <Link className="btn btn-ghost btn-sm" href="/">Back to app</Link>
        </nav>
        {children}
      </div>
    </main>
  );
}
