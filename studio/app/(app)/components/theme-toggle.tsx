"use client";

import { useEffect, useState } from "react";

import { getTheme, setTheme, type ThemeChoice } from "../../theme";
import { Icon, type IconName } from "./icons";

const OPTIONS: { value: ThemeChoice; label: string; icon: IconName }[] = [
  { value: "system", label: "System theme", icon: "monitor" },
  { value: "light", label: "Light theme", icon: "sun" },
  { value: "dark", label: "Dark theme", icon: "moon" },
];

export function ThemeToggle() {
  const [choice, setChoice] = useState<ThemeChoice>("system");

  useEffect(() => {
    setChoice(getTheme());
    const on = (e: Event) => setChoice((e as CustomEvent<ThemeChoice>).detail);
    window.addEventListener("studio-theme", on);
    return () => window.removeEventListener("studio-theme", on);
  }, []);

  return (
    <div className="theme-toggle" role="group" aria-label="Color theme">
      {OPTIONS.map((o) => (
        <button
          key={o.value}
          type="button"
          title={o.label}
          aria-label={o.label}
          aria-pressed={choice === o.value}
          onClick={() => setTheme(o.value)}
        >
          <Icon name={o.icon} size={14} />
        </button>
      ))}
    </div>
  );
}
