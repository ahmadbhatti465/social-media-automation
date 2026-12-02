"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

import {
  approveAction,
  regenerateAction,
  rejectAction,
} from "@/lib/actions";
import type { ContentItem } from "@/lib/types";

interface ApprovalHotkeysProps {
  clientId: string;
  items: ContentItem[];
}

function canApprove(item: ContentItem): boolean {
  return Boolean(item.compliance_jsonb?.passed) && item.status !== "published" && item.status !== "approved";
}

function canReject(item: ContentItem): boolean {
  return item.status !== "published" && item.status !== "approved";
}

function canRegenerate(item: ContentItem): boolean {
  return item.status === "idea" || item.status === "rejected";
}

export function ApprovalHotkeys({ clientId, items }: ApprovalHotkeysProps) {
  const router = useRouter();
  const [index, setIndex] = useState(0);
  const current = items.length ? items[Math.min(index, items.length - 1)] : null;

  useEffect(() => {
    setIndex(0);
  }, [items]);

  const go = (delta: number) => {
    if (!items.length) return;
    setIndex((currentIndex) => (currentIndex + delta + items.length) % items.length);
  };

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null;
      const editable =
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable);
      if (editable || event.metaKey || event.ctrlKey || event.altKey) return;

      const key = event.key.toLowerCase();
      if (key === "j") {
        go(1);
        return;
      }
      if (key === "k") {
        go(-1);
        return;
      }
      if (!current) return;
      if (key === "a") {
        if (canApprove(current)) {
          const fd = new FormData();
          fd.set("client_id", clientId);
          fd.set("id", current.id);
          fd.set("caption", current.caption);
          void approveAction(fd);
        }
        return;
      }
      if (key === "r") {
        if (canReject(current)) {
          const fd = new FormData();
          fd.set("client_id", clientId);
          fd.set("id", current.id);
          fd.set("note", "Rejected via Studio keyboard shortcut");
          void rejectAction(fd);
        }
        return;
      }
      if (key === "e") {
        router.push(`/approvals/${current.id}`);
        return;
      }
      if (key === "g") {
        if (canRegenerate(current)) {
          const fd = new FormData();
          fd.set("client_id", clientId);
          fd.set("id", current.id);
          void regenerateAction(fd);
        }
        return;
      }
    }

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [current, clientId, items, go, router]);

  if (!current) return null;

  return (
    <div className="tiny faint" style={{ position: "fixed", right: 12, bottom: 12, background: "rgba(255,255,255,0.9)", border: "1px solid var(--border, #ddd)", borderRadius: 8, padding: "6px 10px" }}>
      <div>
        Shortcuts: <span className="mono">J</span> next · <span className="mono">K</span> prev ·{" "}
        <span className="mono">A</span> approve · <span className="mono">R</span> reject ·{" "}
        <span className="mono">E</span> edit · <span className="mono">G</span> regenerate
      </div>
    </div>
  );
}
