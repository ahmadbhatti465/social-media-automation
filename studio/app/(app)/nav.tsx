"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Fragment } from "react";

import { Icon, type IconName } from "./components/icons";

export interface NavItem {
  href: string;
  label: string;
  count?: number;
  icon?: IconName;
  /** Heading shown above the first item of each group. */
  section?: string;
}

export function isActive(href: string, pathname: string): boolean {
  return href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`);
}

export function Nav({
  items,
  onNavigate,
}: {
  items: NavItem[];
  onNavigate?: () => void;
}) {
  const pathname = usePathname();
  return (
    <nav className="nav">
      {items.map((item, i) => {
        const active = isActive(item.href, pathname);
        return (
          <Fragment key={item.href}>
            {item.section && item.section !== items[i - 1]?.section ? <div className="nav-section">{item.section}</div> : null}
            <Link
              href={item.href}
              className={`nav-link${active ? " active" : ""}`}
              aria-current={active ? "page" : undefined}
              onClick={onNavigate}
            >
              {item.icon ? <Icon name={item.icon} size={17} /> : null}
              <span>{item.label}</span>
              {item.count ? <span className="badge-count">{item.count}</span> : null}
            </Link>
          </Fragment>
        );
      })}
    </nav>
  );
}
