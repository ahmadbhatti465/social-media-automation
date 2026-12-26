"use client";

import { useCallback, useEffect } from "react";
import { usePathname, useSearchParams } from "next/navigation";

import { showToast } from "./toast-store";

type ToastKind = "ok" | "warn" | "danger" | "info";

interface ParamToast {
  param: string;
  kind: ToastKind;
  title: (value: string) => string;
  detail?: (value: string) => string;
  ms?: number;
}

const PARAM_TOASTS: ParamToast[] = [
  {
    param: "competitor",
    kind: "ok",
    title: (v) => (v === "ran" ? "Competitor report updated" : v === "added" ? "Competitor added" : "Competitor removed"),
    detail: (v) => (v === "ran" ? "Ranking and suggestions are fresh. New drafts are in Approvals." : ""),
  },
  {
    param: "approved",
    kind: "ok",
    title: () => "Approved",
    detail: () => "Your presence was required.",
  },
  {
    param: "rejected",
    kind: "warn",
    title: () => "Rejected",
    detail: () => "The note goes back to the writer.",
  },
  {
    param: "batch",
    kind: "ok",
    title: (v) => `Approved ${v} items`,
    detail: () => "Everything you signed off on is now live.",
  },
  {
    param: "ideated",
    kind: "ok",
    title: () => "New ideas drafted",
    detail: () => "Open one and generate its media.",
  },
  {
    param: "saved",
    kind: "ok",
    title: () => "Settings saved",
  },
  {
    param: "sent",
    kind: "ok",
    title: () => "Message sent",
  },
  {
    param: "called",
    kind: "ok",
    title: () => "Call queued",
  },
  {
    param: "scored",
    kind: "ok",
    title: () => "Rescored",
  },
  {
    param: "dnc",
    kind: "warn",
    title: () => "Marked do-not-call",
  },
  {
    param: "kit",
    kind: "ok",
    title: () => "Kit generated",
    detail: () => "Queued for approval. Nothing posts automatically.",
  },
  {
    param: "report",
    kind: "ok",
    title: () => "Report sent",
  },
  {
    param: "error",
    kind: "danger",
    title: () => "Error",
    detail: (v) => v,
  },
];

export const QUERY_TOAST_PARAMS = new Set(PARAM_TOASTS.map((p) => p.param));

function readParams(sp: ReturnType<typeof useSearchParams>): [string, string][] {
  // Next.js 15 can return either a URLSearchParams-like or a plain object.
  const entries =
    typeof sp.entries === "function"
      ? Array.from(sp.entries())
      : Object.entries(sp as unknown as Record<string, string>);
  return entries as [string, string][];
}

function getParam(sp: ReturnType<typeof useSearchParams>, key: string): string | null {
  if (typeof sp.get === "function") return (sp as URLSearchParams).get(key);
  return ((sp as unknown) as Record<string, string>)[key] ?? null;
}

export default function QueryToasts() {
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const handle = useCallback(() => {
    const params = readParams(searchParams);
    const sp: Record<string, string> = {};
    for (const [k, v] of params) sp[k] = v;

    for (const pt of PARAM_TOASTS) {
      const value = getParam(searchParams, pt.param);
      if (value === null || value === "") continue;
      showToast({
        kind: pt.kind,
        title: pt.title(value),
        detail: pt.detail?.(value),
        ms: pt.ms,
      });
    }

    // strip toast params so the URL stays clean and toasts don't re-fire on refresh
    const next = new URLSearchParams();
    let changed = false;
    for (const [key, value] of params) {
      if (QUERY_TOAST_PARAMS.has(key)) {
        changed = true;
        continue;
      }
      next.set(key, value);
    }
    if (changed) {
      const href = pathname + (next.toString() ? `?${next.toString()}` : "");
      // Only the address changes, and only once the page itself has arrived. Touching the
      // router while the redirect that brought us here is still loading can leave it blank.
      const timer = setInterval(() => {
        if (!document.querySelector(".content .page-slot > *")) return;
        clearInterval(timer);
        window.history.replaceState(null, "", href);
      }, 200);
      return () => clearInterval(timer);
    }
  }, [searchParams, pathname]);

  useEffect(() => handle(), [handle]);
  return null;
}
