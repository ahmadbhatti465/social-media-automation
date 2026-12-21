import Link from "next/link";
import type { ReactNode } from "react";

import { Icon, type IconName } from "./icons";

interface EmptyStateProps {
  icon: IconName;
  title: string;
  children?: ReactNode;
  action?: { href: string; label: string };
  className?: string;
  /** Render without its own card (for use inside an existing card). */
  bare?: boolean;
}

/** Shared glass empty state: icon orb, headline, one line of guidance, optional CTA. */
export function EmptyState({ icon, title, children, action, className = "", bare = false }: EmptyStateProps) {
  return (
    <div className={`${bare ? "" : "card "}empty-state ${className}`.trim()}>
      <div className="empty-orb">
        <Icon name={icon} size={26} />
      </div>
      <h3>{title}</h3>
      {children ? <p>{children}</p> : null}
      {action ? (
        <Link href={action.href} className="btn btn-primary">
          {action.label}
        </Link>
      ) : null}
    </div>
  );
}
