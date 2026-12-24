import Link from "next/link";
import type { ReactNode } from "react";

import { CountUp } from "./count-up";

interface StatCardProps {
  label: string;
  /** Numbers count up; strings (money, durations) render as they are. */
  value: number | string;
  sub?: ReactNode;
  icon?: ReactNode;
  tone?: "accent" | "ok";
  href?: string;
}

/** Headline figure on a glass tile. Shared by every page that shows stats. */
export function StatCard({ label, value, sub, icon, tone = "accent", href }: StatCardProps) {
  const body = (
    <>
      <div className="stat-top">
        <span className="stat-label">{label}</span>
        {icon ? <span className={`icon-tile ${tone}`}>{icon}</span> : null}
      </div>
      <div className="stat-value">{typeof value === "number" ? <CountUp value={value} /> : value}</div>
      {sub ? <div className="stat-sub">{sub}</div> : null}
    </>
  );
  return href ? (
    <Link className="card stat stat-link" href={href}>{body}</Link>
  ) : (
    <div className="card stat">{body}</div>
  );
}
