"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";

import { logoutAction } from "@/lib/actions";
import { initials } from "@/lib/format";

import type { NavItem } from "../nav";
import { Nav } from "../nav";
import { Menu, XIcon, LayoutDashboard } from "./icons";
import { SearchTrigger } from "./command-palette";
import { ThemeToggle } from "./theme-toggle";

interface SidebarProps {
  user: { name?: string | null; email?: string | null; role?: string };
  client: { name?: string | null; brokerage?: string | null };
  pending: number;
  items: NavItem[];
}

export function Sidebar({ user, client, pending, items }: SidebarProps) {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const pathname = usePathname();

  useEffect(() => {
    setSidebarOpen(false);
  }, [pathname]);

  return (
    <aside className={`sidebar ${sidebarOpen ? "open" : ""}`}>
      <button
        onClick={() => setSidebarOpen((o) => !o)}
        className="btn-icon"
        aria-label="Toggle navigation"
        style={{
          position: "fixed",
          top: 14,
          left: 14,
          zIndex: 50,
          background: "var(--surface)",
          border: "1px solid var(--border)",
        }}
      >
        {sidebarOpen ? <XIcon size={18} /> : <Menu size={18} />}
      </button>
      <Link href="/" className="brandmark">
        <LayoutDashboard size={20} style={{ marginRight: 8, verticalAlign: -1 }} />
        Studio
        <span>{client.name ? `${client.name} · ${client.brokerage || "Independent"}` : "Real Estate Automation"}</span>
      </Link>

      <SearchTrigger />

      <Nav items={items} />

      <div className="sidebar-foot">
        <div className="who">
          <div className="avatar">{initials(user.name || user.email || "U")}</div>
          <div>
            <b>{user.name || user.email}</b>
            <small>{user.role}</small>
          </div>
        </div>
        <ThemeToggle />
        <form action={logoutAction}>
          <button className="btn btn-ghost btn-sm btn-block" type="submit">
            Sign out
          </button>
        </form>
      </div>
    </aside>
  );
}
