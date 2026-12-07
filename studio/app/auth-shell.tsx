import type { ReactNode } from "react";

import { Icon } from "./(app)/components/icons";

interface AuthShellProps {
  children: ReactNode;
  headline?: ReactNode;
  sub?: string;
  bullets?: string[];
  note?: string;
  footer: string;
}

const DEFAULT_HEADLINE = (
  <>
    Marketing that runs itself. <em>Approval that stays yours.</em>
  </>
);

const DEFAULT_BULLETS = [
  "A single queue for every draft, from reel to email.",
  "Launch kits rendered from the facts you enter — not guesswork.",
  "Compliance checked before anything can be approved.",
];

/**
 * Shared two-column frame for /login and /signup. Keeps both auth screens on
 * the same brand surface while each page owns its form and messaging.
 */
export default function AuthShell({
  children,
  headline = DEFAULT_HEADLINE,
  sub = "Content, listing launch kits, speed-to-lead and an AI caller — all in one calm workspace, with a human signing off on every post.",
  bullets = DEFAULT_BULLETS,
  note = "Fair Housing and TCPA gates are enforced on every asset.",
  footer,
}: AuthShellProps) {
  return (
    <main className="login">
      <aside className="login-aside">
        <div className="login-brand">
          <span className="brand-tile">
            <Icon name="zap" size={22} strokeWidth={2} />
          </span>
          <div>
            <b>Studio</b>
            <span>Real Estate Automation</span>
          </div>
        </div>

        <div className="login-aside-body">
          <h1 className="login-headline">{headline}</h1>
          <p className="login-sub">{sub}</p>

          <ul className="login-list">
            {bullets.map((item) => (
              <li key={item}>
                <span className="login-check">
                  <Icon name="check" size={13} strokeWidth={2.5} />
                </span>
                {item}
              </li>
            ))}
          </ul>
        </div>

        <div className="login-note">
          <Icon name="shield" size={14} />
          {note}
        </div>
      </aside>

      <section className="login-main">
        <div className="login-card">
          {children}
          <p className="login-foot">{footer}</p>
        </div>
      </section>
    </main>
  );
}
