"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { logoutAction } from "@/lib/actions";
import { APP_NAME, TAGLINE } from "@/lib/brand";
import { initials } from "@/lib/format";
import { workspaceLabel } from "@/lib/industries";

import type { NavItem } from "../nav";
import { isActive, Nav } from "../nav";
import { Icon } from "./icons";
import { SearchTrigger } from "./command-palette";
import { ThemeToggle } from "./theme-toggle";
import { StaleTab, WorkspaceSwitch, type SwitchItem } from "./workspace-switch";

interface AppFrameProps {
  user: { name?: string | null; email?: string | null; role?: string };
  client: { id: string; name?: string | null; brokerage?: string | null; industry?: string };
  pending: number;
  items: NavItem[];
  workspaces: SwitchItem[];
  /** The workspace chosen when this page was made. */
  seen: string;
  children: React.ReactNode;
}

/** Sidebar, top bar and content column. Below 980px the sidebar becomes a drawer. */
export function AppFrame({ user, client, pending, items, workspaces, seen, children }: AppFrameProps) {
  const [open, setOpen] = useState(false);
  const pathname = usePathname();
  const menuButton = useRef<HTMLButtonElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const current = items.find((item) => isActive(item.href, pathname));

  // Pages that already lead with their own review button don't need a second one.
  const showReview = pending > 0 && pathname !== "/" && !pathname.startsWith("/approvals");

  const close = () => {
    setOpen(false);
    menuButton.current?.focus();
  };

  useEffect(() => {
    setOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!open) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    closeButton.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") close();
    };
    // Growing past the breakpoint turns the drawer back into a sidebar.
    const wide = window.matchMedia("(min-width: 981px)");
    const onWide = () => setOpen(false);
    window.addEventListener("keydown", onKeyDown);
    wide.addEventListener("change", onWide);
    return () => {
      document.body.style.overflow = previous;
      window.removeEventListener("keydown", onKeyDown);
      wide.removeEventListener("change", onWide);
    };
  }, [open]);

  return (
    <div className="shell">
      <div className={`sidebar-backdrop${open ? " show" : ""}`} onClick={close} aria-hidden="true" />

      <aside id="app-sidebar" className={`sidebar${open ? " open" : ""}`} aria-label="Main navigation">
        <div className="sidebar-top">
          <Link href="/" className="brandmark">
            <span className="brand-tile">
              <Icon name="zap" size={19} strokeWidth={2} />
            </span>
            <span className="brand-text">
              <b>{APP_NAME}</b>
              <span>{workspaceLabel(client) || TAGLINE}</span>
            </span>
          </Link>
          <button ref={closeButton} type="button" className="btn btn-ghost btn-icon sidebar-close" onClick={close} aria-label="Close menu">
            <Icon name="close" size={18} />
          </button>
        </div>

        {workspaces.length > 1 ? <WorkspaceSwitch key={client.id} current={{ id: client.id, name: client.name ?? "" }} items={workspaces} /> : null}

        <div className="sidebar-scroll">
          <Nav items={items} onNavigate={() => setOpen(false)} />
        </div>

        <div className="sidebar-foot">
          <div className="spread" style={{ flexWrap: "nowrap" }}>
            <div className="who">
              <div className="avatar" aria-hidden="true">{initials(user.name || user.email || "U")}</div>
              <div>
                <b>{user.name || user.email}</b>
                <small>{user.role}</small>
              </div>
            </div>
            <form action={logoutAction}>
              <button className="btn btn-ghost btn-icon btn-sm" type="submit" aria-label="Sign out" title="Sign out">
                <Icon name="logout" size={16} />
              </button>
            </form>
          </div>
          <ThemeToggle />
        </div>
      </aside>

      <main className="main">
        <header className="topbar">
          <button
            ref={menuButton}
            type="button"
            className="btn btn-ghost btn-icon menu-btn"
            onClick={() => setOpen(true)}
            aria-label="Open menu"
            aria-expanded={open}
            aria-controls="app-sidebar"
          >
            <Icon name="menu" size={19} />
          </button>
          <div className="crumb">
            <span>{client.brokerage || client.name || APP_NAME}</span>
            <Icon name="chevron-right" size={14} />
            <b>{current?.label ?? (pathname.startsWith("/runs/") ? "Run" : pathname === "/onboarding" ? "Get started" : APP_NAME)}</b>
          </div>
          <div className="topbar-actions">
            <SearchTrigger />
            {showReview ? (
              <Link href="/approvals" className="btn btn-primary">
                <Icon name="approvals" size={15} />
                Review {pending}
              </Link>
            ) : null}
          </div>
        </header>
        {children}
      </main>
      <StaleTab seen={seen} current={{ id: client.id, name: client.name ?? "" }} />
    </div>
  );
}
