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
    <div className="hotkeys" role="note" aria-label="Keyboard shortcuts">
      <span className="hotkeys-label">Shortcuts</span>
      <span>
        <span className="kbd">J</span>
        <span className="kbd">K</span> move
      </span>
      <span>
        <span className="kbd">A</span> approve
      </span>
      <span>
        <span className="kbd">R</span> reject
      </span>
      <span>
        <span className="kbd">E</span> edit
      </span>
      <span>
        <span className="kbd">G</span> regenerate
      </span>
    </div>
  );
}
