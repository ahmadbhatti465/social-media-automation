import Link from "next/link";

import { logoutAction } from "@/lib/actions";
import { requireUser } from "@/lib/auth";
import { initials } from "@/lib/format";
import { pendingApprovalCount, resolveClient } from "@/lib/queries";

import { Nav, type NavItem } from "./nav";
import QueryToasts from "../query-toasts";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();
  const client = await resolveClient(user);
  const pending = await pendingApprovalCount(client.id);

  const items: NavItem[] = [
    { href: "/", label: "Overview" },
    { href: "/approvals", label: "Approvals", count: pending },
    { href: "/listings", label: "Listings" },
    { href: "/leads", label: "Leads" },
    { href: "/calls", label: "Calls" },
    { href: "/calendar", label: "Calendar" },
    { href: "/analytics", label: "Analytics" },
    { href: "/settings", label: "Settings" },
  ];

  return (
    <div className="shell">
      <aside className="sidebar">
        <Link href="/" className="brandmark">
          Studio
          <span>
            {client.name} · {client.brokerage || "Independent"}
          </span>
        </Link>

        <Nav items={items} />

        <div className="sidebar-foot">
          <div className="who">
            <div className="avatar">{initials(user.name || user.email)}</div>
            <div>
              <b>{user.name || user.email}</b>
              <small>{user.role}</small>
            </div>
          </div>
          <form action={logoutAction}>
            <button className="btn btn-ghost btn-sm btn-block" type="submit">
              Sign out
            </button>
          </form>
        </div>
      </aside>

      <main className="main">
        <div className="content">{children}</div>
      </main>

      <QueryToasts />
    </div>
  );
}
