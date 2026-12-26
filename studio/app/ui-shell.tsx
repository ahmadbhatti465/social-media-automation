"use client";

import { useCallback, useEffect, useState } from "react";
import { usePathname } from "next/navigation";

import { Icon, type IconName } from "./(app)/components/icons";
import { BlankGuard } from "./blank-guard";
import { onToast, type Toast } from "./toast-store";

const KIND_META: Record<Toast["kind"], { className: string; icon: IconName }> = {
  ok: { className: "toast-ok", icon: "check-circle" },
  warn: { className: "toast-warn", icon: "alert-triangle" },
  danger: { className: "toast-danger", icon: "alert-circle" },
  info: { className: "toast-info", icon: "info" },
};

export default function UIShell({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const pathname = usePathname();

  // register the toast emitter so QueryToasts (and any client code) can raise toasts
  useEffect(() => {
    onToast((t) => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      setToasts((prev) => [...prev, { ...t, id, ms: t.ms ?? 4500 }]);
    });
  }, []);

  // clear toasts when navigating away
  useEffect(() => {
    setToasts([]);
  }, [pathname]);

  // auto-dismiss timers
  useEffect(() => {
    const timers = toasts.map((t) => {
      const id = t.id;
      return setTimeout(() => {
        setToasts((prev) => prev.map((x) => (x.id === id ? { ...x, exiting: true } : x)));
        setTimeout(() => setToasts((prev) => prev.filter((x) => x.id !== id)), 240);
      }, t.ms);
    });
    return () => timers.forEach((t) => clearTimeout(t));
  }, [toasts]);

  const dismiss = useCallback((id: string) => {
    setToasts((prev) => prev.map((x) => (x.id === id ? { ...x, exiting: true } : x)));
    setTimeout(() => setToasts((prev) => prev.filter((x) => x.id !== id)), 240);
  }, []);

  return (
    <>
      <div className="page-slot">{children}</div>
      <BlankGuard />
      <div className="toast-root" aria-live="polite" aria-label="Notifications">
        {toasts.map((t) => {
          const meta = KIND_META[t.kind];
          return (
            <div
              key={t.id}
              className={`toast ${meta.className} ${t.exiting ? "toast-exit" : ""}`}
              role="alert"
            >
              <span className="toast-icon">
                <Icon name={meta.icon} size={17} strokeWidth={2} />
              </span>
              <div className="toast-body">
                <div className="toast-title">{t.title}</div>
                {t.detail ? <div className="toast-detail">{t.detail}</div> : null}
              </div>
              <button
                onClick={() => dismiss(t.id)}
                className="toast-close"
                aria-label="Dismiss notification"
              >
                <Icon name="close" size={14} />
              </button>
            </div>
          );
        })}
      </div>
    </>
  );
}
