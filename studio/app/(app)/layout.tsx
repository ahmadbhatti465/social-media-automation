import Link from "next/link";

import { logoutAction } from "@/lib/actions";
import { requireUser } from "@/lib/auth";
import { initials } from "@/lib/format";
import { pendingApprovalCount, resolveClient } from "@/lib/queries";

import { Nav, type NavItem } from "./nav";
import QueryToasts from "../query-toasts";
import { Sidebar } from "./components/sidebar";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();
  const client = await resolveClient(user);
  const pending = await pendingApprovalCount(client.id);

  const items: NavItem[] = [
    { href: "/", label: "Overview", icon: "dashboard" },
    { href: "/approvals", label: "Approvals", icon: "file-text", count: pending },
    { href: "/listings", label: "Listings", icon: "file-text" },
    { href: "/leads", label: "Leads", icon: "users" },
    { href: "/calls", label: "Calls", icon: "phone" },
    { href: "/calendar", label: "Calendar", icon: "calendar" },
    { href: "/analytics", label: "Analytics", icon: "bar-chart" },
    { href: "/settings", label: "Settings", icon: "settings" },
  ];

  return (
    <div className="shell">
      <Sidebar user={user} client={client} pending={pending} items={items} />

      <main className="main">
        <div className="content">{children}</div>
      </main>

      <QueryToasts />
    </div>
  );
}
