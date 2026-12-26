import { cookies } from "next/headers";

import { requireUser, WORKSPACE_COOKIE } from "@/lib/auth";
import { workspacesOf } from "@/lib/workspaces";
import { relative } from "@/lib/format";
import { packFor } from "@/lib/industries";
import { pendingApprovalCount, resolveClient } from "@/lib/queries";

import { getOnboarding } from "@/lib/onboarding";
import { platformLevel } from "@/lib/platform/admin";
import { can } from "@/lib/rbac";
import { listPendingApprovals } from "@/lib/runtime/approvals";
import type { NavItem } from "./nav";
import QueryToasts from "../query-toasts";
import { AppFrame } from "./components/sidebar";
import { CommandPalette } from "./components/command-palette";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();
  const client = await resolveClient(user);
  const pending = await pendingApprovalCount(client.id);
  const runtimePending = (await listPendingApprovals(client.id).catch(() => [])).length;

  // Navigation extras must never take the whole app down.
  const [setup, operator, workspaces] = await Promise.all([
    can(user.role, "manage_agents") && !user.support ? getOnboarding(client.id).catch(() => null) : null,
    user.support ? null : platformLevel(user.id).catch(() => null),
    user.support ? [] : workspacesOf(user.id).catch(() => []),
  ]);

  const seen = (await cookies()).get(WORKSPACE_COOKIE)?.value.split(".")[0] ?? "";

  const items: NavItem[] = [
    ...(workspaces.length > 1 || operator === "admin" ? [{ href: "/clients", label: "Clients", icon: "leads" as const }] : []),
    ...(setup && !setup.complete && !setup.dismissed ? [{ href: "/onboarding", label: "Get started", icon: "zap" as const, count: setup.remaining }] : []),
    { href: "/", label: "Overview", icon: "overview" },
    { href: "/command-center", label: "Command Center", icon: "zap" },
    { href: "/plan", label: "Monthly plan", icon: "calendar" },
    { href: "/agents", label: "Agents", icon: "sparkles" },
    { href: "/inbox", label: "Inbox", icon: "check", count: runtimePending },
    { href: "/approvals", label: "Approvals", icon: "approvals", count: pending },
    ...(packFor(client.industry).hasListings ? [{ href: "/listings", label: "Listings", icon: "listings" as const, section: "Pipeline" }] : []),
    { href: "/leads", label: "Leads", icon: "leads", section: "Pipeline" },
    { href: "/calls", label: "Calls", icon: "calls", section: "Pipeline" },
    { href: "/calendar", label: "Calendar", icon: "calendar", section: "Pipeline" },
    { href: "/results", label: "Results", icon: "check", section: "Insights" },
    { href: "/competitors", label: "Competitors", icon: "target", section: "Insights" },
    { href: "/analytics", label: "Analytics", icon: "analytics", section: "Insights" },
    { href: "/settings", label: "Settings", icon: "settings", section: "Workspace" },
    ...(operator ? [{ href: "/admin", label: "Platform admin", icon: "alert-circle" as const, section: "Workspace" }] : []),
  ];

  return (
    <>
      <AppFrame user={user} client={client} pending={pending} items={items} workspaces={workspaces.map(({ id, name }) => ({ id, name }))} seen={seen}>
        <div className="content">
          {user.support ? (
            <div className="notice notice-warn row" role="status" style={{ justifyContent: "space-between", marginBottom: 16 }}>
              <span>{user.support.active
                ? <>Support session: viewing <strong>{user.support.workspace}</strong>, read-only. It ends {relative(user.support.expires_at)}. The customer can see this in their audit log.</>
                : "Your support session has ended. Leave it to make changes again."}</span>
              <form action="/api/support/end" method="post"><button className="btn btn-sm" type="submit">Leave support session</button></form>
            </div>
          ) : null}
          <div className="page-slot">{children}</div>
        </div>
      </AppFrame>

      <CommandPalette items={items} />
      <QueryToasts />
    </>
  );
}
