"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { setTheme } from "../../theme";
import type { NavItem } from "../nav";
import { Icon, type IconName } from "./icons";

interface Command {
  id: string;
  group: "Go to" | "Actions" | "Theme";
  label: string;
  hint?: string;
  icon: IconName;
  run: () => void;
}

export const OPEN_PALETTE_EVENT = "studio-open-palette";

export function SearchTrigger() {
  return (
    <button
      type="button"
      className="search-trigger"
      onClick={() => window.dispatchEvent(new Event(OPEN_PALETTE_EVENT))}
      aria-label="Open command palette"
    >
      <Icon name="search" size={15} />
      <span className="search-label">Search…</span>
      <span className="kbd">Ctrl K</span>
    </button>
  );
}

export function CommandPalette({ items }: { items: NavItem[] }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const close = useCallback(() => {
    setOpen(false);
    setQuery("");
    setActive(0);
  }, []);

  const commands = useMemo<Command[]>(() => {
    const go = (href: string) => () => router.push(href);
    return [
      ...items.map<Command>((i) => ({
        id: `go:${i.href}`,
        group: "Go to",
        label: i.label,
        hint: i.count ? `${i.count} pending` : undefined,
        icon: i.icon ?? "arrow-right",
        run: go(i.href),
      })),
      ...(items.some((i) => i.href === "/listings") ? [{ id: "new-listing", group: "Actions", label: "New listing", icon: "plus" as const, run: go("/listings/new") } satisfies Command] : []),
      { id: "new-goal", group: "Actions", label: "Launch a campaign goal", icon: "zap", run: go("/command-center") },
      { id: "pending", group: "Actions", label: "Review pending approvals", icon: "check-circle", run: go("/approvals") },
      { id: "t-system", group: "Theme", label: "Use system theme", icon: "monitor", run: () => setTheme("system") },
      { id: "t-light", group: "Theme", label: "Use light theme", icon: "sun", run: () => setTheme("light") },
      { id: "t-dark", group: "Theme", label: "Use dark theme", icon: "moon", run: () => setTheme("dark") },
    ];
  }, [items, router]);

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return commands;
    return commands.filter((c) => `${c.group} ${c.label}`.toLowerCase().includes(q));
  }, [commands, query]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen((o) => !o);
      }
    };
    const onOpen = () => setOpen(true);
    window.addEventListener("keydown", onKey);
    window.addEventListener(OPEN_PALETTE_EVENT, onOpen);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener(OPEN_PALETTE_EVENT, onOpen);
    };
  }, []);

  useEffect(() => {
    if (open) inputRef.current?.focus();
  }, [open]);

  useEffect(() => setActive(0), [query]);

  useEffect(() => {
    listRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  }, [active]);

  if (!open) return null;

  const choose = (c: Command | undefined) => {
    if (!c) return;
    close();
    c.run();
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") close();
    else if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((a) => (results.length ? (a + 1) % results.length : 0));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => (results.length ? (a - 1 + results.length) % results.length : 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      choose(results[active]);
    }
  };

  let lastGroup = "";
  return (
    <div className="cmdk-overlay" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="cmdk" role="dialog" aria-modal="true" aria-label="Command palette" onKeyDown={onKeyDown}>
        <div className="cmdk-input-row">
          <Icon name="search" size={18} />
          <input
            ref={inputRef}
            className="cmdk-input"
            placeholder="Search pages and actions…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            role="combobox"
            aria-expanded="true"
            aria-controls="cmdk-list"
            aria-activedescendant={results[active] ? `cmdk-${results[active].id}` : undefined}
          />
          <span className="kbd">Esc</span>
        </div>
        <div className="cmdk-list" id="cmdk-list" role="listbox" ref={listRef}>
          {results.length === 0 ? (
            <div className="cmdk-empty">No results for “{query}”</div>
          ) : (
            results.map((c, i) => {
              const header = c.group !== lastGroup ? <div className="cmdk-group">{c.group}</div> : null;
              lastGroup = c.group;
              return (
                <div key={c.id}>
                  {header}
                  <button
                    id={`cmdk-${c.id}`}
                    type="button"
                    role="option"
                    className="cmdk-item"
                    aria-selected={i === active}
                    onMouseMove={() => setActive(i)}
                    onClick={() => choose(c)}
                  >
                    <Icon name={c.icon} />
                    {c.label}
                    {c.hint ? <small>{c.hint}</small> : null}
                  </button>
                </div>
              );
            })
          )}
        </div>
        <div className="cmdk-foot">
          <span><span className="kbd">↑</span><span className="kbd">↓</span> navigate</span>
          <span><Icon name="corner-down-left" size={12} /> select</span>
          <span><span className="kbd">Esc</span> close</span>
        </div>
      </div>
    </div>
  );
}
