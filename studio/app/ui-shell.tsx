"use client";

import { useCallback, useEffect, useState } from "react";
import { usePathname } from "next/navigation";

import { onToast, type Toast } from "./toast-store";

const KIND_CLASS: Record<Toast["kind"], string> = {
  ok: "notice-ok",
  warn: "notice-warn",
  danger: "notice-danger",
  info: "notice",
};

function Icon({ kind }: { kind: Toast["kind"] }) {
  const svgs: Record<Toast["kind"], string> = {
    ok: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"></polyline></svg>`,
    warn: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"></path><line x1="12" y1="9" x2="12" y2="13"></line><line x1="12" y1="17" x2="12.01" y2="17"></line></svg>`,
    danger: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"></circle><line x1="12" y1="8" x2="12" y2="12"></line><line x1="12" y1="16" x2="12.01" y2="16"></line></svg>`,
    info: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9h16m0 0v8m0 0L4 17m0 0L4 9m11 9v-8m0 8l4-4m-4 4l-4 4m4 4v4"></path></svg>`,
  };
  return <span
    dangerouslySetInnerHTML={{ __html: svgs[kind] }}
    style={{ width: 16, height: 16, flex: "0 0 auto", marginTop: 1 }}
  />;
}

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
        setTimeout(() => setToasts((prev) => prev.filter((x) => x.id !== id)), 300);
      }, t.ms);
    });
    return () => timers.forEach((t) => clearTimeout(t));
  }, [toasts]);

  const dismiss = useCallback((id: string) => {
    setToasts((prev) => prev.map((x) => (x.id === id ? { ...x, exiting: true } : x)));
    setTimeout(() => setToasts((prev) => prev.filter((x) => x.id !== id)), 300);
  }, []);

  // scroll reveal observer
  useEffect(() => {
    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            (entry.target as HTMLElement).classList.add("revealed");
            observer.unobserve(entry.target);
          }
        });
      },
      { threshold: 0.1, rootMargin: "0px 0px -80px 0px" },
    );
    document.querySelectorAll(".reveal").forEach((el) => observer.observe(el));
    return () => observer.disconnect();
  }, []);

  // animated counters for [data-target]
  useEffect(() => {
    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (!entry.isIntersecting) return;
          const el = entry.target as HTMLElement & { dataset: DOMStringMap };
          const target = Number(el.dataset.target ?? "0");
          if (!Number.isFinite(target) || el.dataset.done === "1") return;
          const duration = 900;
          const startTime = performance.now();
          const step = (now: number) => {
            const p = Math.min(1, (now - startTime) / duration);
            const eased = 1 - Math.pow(1 - p, 3);
            el.textContent = Math.round(target * eased).toLocaleString();
            if (p < 1) requestAnimationFrame(step);
            else { el.dataset.done = "1"; el.classList.add("animate-scale-in"); }
          };
          requestAnimationFrame(step);
          observer.unobserve(entry.target);
        });
      },
      { threshold: 0.25, rootMargin: "0px 0px -60px 0px" },
    );
    document.querySelectorAll('[data-target]').forEach((el) => observer.observe(el));
    return () => observer.disconnect();
  }, []);

  return (
    <>
      {children}
      <div className="toast-root" aria-live="polite" aria-label="Notifications">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={`toast ${KIND_CLASS[t.kind]} ${t.exiting ? "toast-exit" : ""}`}
            role="alert"
          >
            <div style={{ display: "flex", alignItems: "start", gap: 9 }}>
              <Icon kind={t.kind} />
              <div>
                <div className="small muted" style={{ marginBottom: 2 }}>{t.title}</div>
                {t.detail ? <div className="tiny faint">{t.detail}</div> : null}
              </div>
              <button
                onClick={() => dismiss(t.id)}
                className="btn-ghost btn-sm"
                style={{ marginTop: -3, padding: 4, opacity: 0.55 }}
                aria-label="Dismiss"
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
              </button>
            </div>
          </div>
        ))}
      </div>
    </>
  );
}
