"use client";

export interface Toast {
  id: string;
  kind: "ok" | "warn" | "danger" | "info";
  title: string;
  detail?: string;
  ms?: number;
  exiting?: boolean;
}

let emitter: ((toast: Omit<Toast, "id">) => void) | null = null;

/** Register a consumer (UIShell) that receives newly shown toasts. */
export function onToast(cb: (toast: Omit<Toast, "id">) => void) {
  emitter = cb;
}

/** Call from anywhere in the client tree to raise a toast. */
export function showToast(toast: Omit<Toast, "id">) {
  emitter?.(toast);
}
