"use client";

import { useEffect, useState } from "react";

/**
 * After a button saves and moves to another page, Next.js 15.5 now and then leaves the page
 * empty: the new page has arrived, but React is never told to try drawing it again. Any state
 * change makes it try, so this makes one whenever a page area is empty. The areas are marked
 * with the class "page-slot", and are only ever empty for a moment while a page is changing.
 */
export function BlankGuard() {
  const [, nudge] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => {
      if ([...document.querySelectorAll(".page-slot")].some((slot) => !slot.firstElementChild)) nudge((n) => n + 1);
    }, 100);
    return () => clearInterval(timer);
  }, []);
  return null;
}
