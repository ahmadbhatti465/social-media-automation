import type { Metadata } from "next";
import "./globals.css";

import UIShell from "./ui-shell";

export const metadata: Metadata = {
  title: "Studio — Real Estate Automation",
  description:
    "Approval queue, listing launch kits, speed-to-lead and reporting for a real estate agent.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <UIShell>{children}</UIShell>
      </body>
    </html>
  );
}
