"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";

import { logoutAction } from "@/lib/actions";

import { Icon } from "./components/icons";
import { Nav, type NavItem } from "./nav";

interface AppShellProps {
  items: NavItem[];
  user: { name: string; role: string };
  client: { name: string; brokerage: string };
  initials: string;
  children: React.ReactNode;
}

export function AppShell({ items, user, client, initials, children }: AppShellProps) {
  const [open, setOpen] = useState(false);
  const pathname = usePathname();
  const pending = items.find((item) => item.href === "/approvals")?.count ?? 0;

  // Close the drawer whenever the route changes.
  useEffect(() => {
    setOpen(false);
  }, [pathname]);

  // Lock scroll and allow Escape to close while the mobile drawer is open.
  useEffect(() => {
    if (!open) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = previous;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const close = () => setOpen(false);

  return (
    <div className="shell">
      <div
        className={`sidebar-backdrop${open ? " show" : ""}`}
        onClick={close}
        aria-hidden="true"
      />

      <aside className={`sidebar${open ? " open" : ""}`} aria-label="Main navigation">
        <div className="sidebar-top">
          <Link href="/" className="brandmark" onClick={close}>
            <span className="brand-tile">
              <Icon name="zap" size={20} strokeWidth={2} />
            </span>
            <span className="brand-text">
              <b>Studio</b>
              <span>
                {client.name} · {client.brokerage || "Independent"}
              </span>
            </span>
          </Link>
          <button
            type="button"
            className="sidebar-close"
            onClick={close}
            aria-label="Close menu"
          >
            <Icon name="close" size={17} />
          </button>
        </div>

        <div className="sidebar-scroll">
          <Nav items={items} onNavigate={close} />
        </div>

        <div className="sidebar-foot">
          <div className="who">
            <div className="avatar">{initials}</div>
            <div className="who-text">
              <b>{user.name}</b>
              <small>{user.role}</small>
            </div>
          </div>
          <form action={logoutAction}>
            <button className="btn btn-ghost btn-sm btn-block signout" type="submit">
              <Icon name="logout" size={15} />
              Sign out
            </button>
          </form>
        </div>
      </aside>

      <main className="main">
        <header className="topbar">
          <button
            type="button"
            className="btn btn-ghost btn-icon"
            onClick={() => setOpen(true)}
            aria-label="Open menu"
            aria-expanded={open}
          >
            <Icon name="menu" size={20} />
          </button>
          <Link href="/" className="topbar-brand" onClick={close}>
            <span className="brand-tile">
              <Icon name="zap" size={17} strokeWidth={2} />
            </span>
            <b>Studio</b>
          </Link>
          <div className="topbar-actions">
            {pending > 0 ? (
              <Link href="/approvals" className="btn btn-primary btn-sm">
                <Icon name="approvals" size={14} />
                Review {pending}
              </Link>
            ) : null}
          </div>
        </header>

        <div className="content">{children}</div>
      </main>
    </div>
  );
}
