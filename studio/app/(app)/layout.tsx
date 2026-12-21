import Link from "next/link";

import { logoutAction } from "@/lib/actions";
import { requireUser } from "@/lib/auth";
import { initials } from "@/lib/format";
import { pendingApprovalCount, resolveClient } from "@/lib/queries";

import { Nav, type NavItem } from "./nav";
import QueryToasts from "../query-toasts";
import { Sidebar } from "./components/sidebar";
import { CommandPalette } from "./components/command-palette";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();
  const client = await resolveClient(user);
  const pending = await pendingApprovalCount(client.id);

  const items: NavItem[] = [
    { href: "/", label: "Overview", icon: "overview" },
    { href: "/command-center", label: "Command Center", icon: "zap" },
    { href: "/approvals", label: "Approvals", icon: "approvals", count: pending },
    { href: "/listings", label: "Listings", icon: "listings" },
    { href: "/leads", label: "Leads", icon: "leads" },
    { href: "/calls", label: "Calls", icon: "calls" },
    { href: "/calendar", label: "Calendar", icon: "calendar" },
    { href: "/competitors", label: "Competitors", icon: "target" },
    { href: "/analytics", label: "Analytics", icon: "analytics" },
    { href: "/settings", label: "Settings", icon: "settings" },
  ];

  return (
    <div className="shell">
      <Sidebar user={user} client={client} pending={pending} items={items} />

      <main className="main">
        <div className="content">{children}</div>
      </main>

      <CommandPalette items={items} />
      <QueryToasts />
    </div>
  );
}
