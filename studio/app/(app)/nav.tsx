"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import { LayoutDashboard, FileText, Users, Phone, Calendar, BarChart, Settings } from "./components/icons";

export interface NavItem {
  href: string;
  label: string;
  count?: number;
  icon?: string | React.ReactNode;
}

const ICONS: Record<string, React.ReactNode> = {
  dashboard: <LayoutDashboard size={16} />,
  "file-text": <FileText size={16} />,
  users: <Users size={16} />,
  phone: <Phone size={16} />,
  calendar: <Calendar size={16} />,
  "bar-chart": <BarChart size={16} />,
  settings: <Settings size={16} />,
};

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
      {items.map((item) => {
        const active =
          item.href === "/"
            ? pathname === "/"
            : pathname === item.href || pathname.startsWith(`${item.href}/`);
        return (
          <Link
            key={item.href}
            href={item.href}
            className={`nav-link${active ? " active" : ""}`}
            aria-current={active ? "page" : undefined}
            onClick={onNavigate}
          >
            {typeof item.icon === "string" ? ICONS[item.icon] : item.icon ?? ICONS[item.label.toLowerCase()]}
            <span>{item.label}</span>
            {item.count ? <span className="badge-count">{item.count}</span> : null}
          </Link>
        );
      })}
    </nav>
  );
}
