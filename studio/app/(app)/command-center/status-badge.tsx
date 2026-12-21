import { titleCase } from "@/lib/format";

export function statusBadge(s: string) {
  const cls = s === "COMPLETED" ? "badge-ok" : s === "FAILED" ? "badge-danger" : s === "AWAITING_APPROVAL" ? "badge-warn" : "badge-accent";
  return <span className={`badge ${cls}`}>{titleCase(s.toLowerCase().replaceAll("_", " "))}</span>;
}
