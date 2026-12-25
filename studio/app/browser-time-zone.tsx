"use client";

import { useEffect, useRef } from "react";

/** Sends the visitor's own time zone with the form. Empty without JavaScript; the server then uses the country's. */
export function BrowserTimeZone({ name = "timezone" }: { name?: string }) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => { if (ref.current) ref.current.value = Intl.DateTimeFormat().resolvedOptions().timeZone; }, []);
  return <input ref={ref} type="hidden" name={name} defaultValue="" />;
}
