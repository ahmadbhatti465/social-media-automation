import Link from "next/link";

import { requireUser } from "@/lib/auth";
import { fmtTime, titleCase } from "@/lib/format";
import {
  listAppointments,
  listContent,
  resolveClient,
} from "@/lib/queries";

export const dynamic = "force-dynamic";

export default async function CalendarPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const user = await requireUser();
  const client = await resolveClient(user);
  const sp = await searchParams;

  const now = new Date();
  const monthParam = sp.month;
  const cursor = monthParam ? new Date(`${monthParam}-01T00:00:00`) : new Date(now.getFullYear(), now.getMonth(), 1);
  const year = cursor.getFullYear();
  const month = cursor.getMonth();

  const [items, appointments] = await Promise.all([
    listContent(client.id, ["approved", "scheduled", "published", "pending_approval"], 200),
    listAppointments(client.id),
  ]);

  const first = new Date(year, month, 1);
  const startOffset = first.getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const cells: (number | null)[] = [
    ...Array(startOffset).fill(null),
    ...Array.from({ length: daysInMonth }, (_, i) => i + 1),
  ];
  while (cells.length % 7 !== 0) cells.push(null);

  const byDay = new Map<number, { label: string; kind: "post" | "appt"; time: string }[]>();
  for (const item of items) {
    if (!item.scheduled_at) continue;
    const d = new Date(item.scheduled_at);
    if (d.getFullYear() !== year || d.getMonth() !== month) continue;
    push(d.getDate(), {
      label: item.hook || titleCase(item.type),
      kind: "post",
      time: fmtTime(d),
    });
  }
  for (const a of appointments) {
    const d = new Date(a.slot_at);
    if (d.getFullYear() !== year || d.getMonth() !== month) continue;
    push(d.getDate(), {
      label: `${a.contact_name || "Lead"} · ${titleCase(a.type)}`,
      kind: "appt",
      time: fmtTime(d),
    });
  }

  function push(day: number, entry: { label: string; kind: "post" | "appt"; time: string }) {
    const list = byDay.get(day) ?? [];
    list.push(entry);
    byDay.set(day, list);
  }

  const prev = new Date(year, month - 1, 1);
  const next = new Date(year, month + 1, 1);
  const key = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;

  return (
    <>
      <div className="page-head animate-in delay-75">
        <div>
          <h1>Calendar</h1>
          <p>Content and appointments in {first.toLocaleString("en-US", { month: "long", year: "numeric" })}.</p>
        </div>
        <div className="actions">
          <Link className="btn btn-sm btn-ripple" href={`/calendar?month=${key(prev)}`}>
            ← Previous
          </Link>
          <Link className="btn btn-sm btn-ripple" href="/calendar">
            Today
          </Link>
          <Link className="btn btn-sm btn-ripple" href={`/calendar?month=${key(next)}`}>
            Next →
          </Link>
        </div>
      </div>

      <div
        className="card reveal delay-150"
        style={{ display: "grid", gridTemplateColumns: "repeat(7, 1fr)", overflow: "hidden" }}
      >
        {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d) => (
          <div
            key={d}
            className="tiny faint"
            style={{ padding: "10px 12px", borderBottom: "1px solid var(--border)" }}
          >
            {d}
          </div>
        ))}

        {cells.map((day, i) => (
          <div
            key={i}
            style={{
              minHeight: 118,
              padding: 8,
              borderRight: (i + 1) % 7 === 0 ? 0 : "1px solid var(--border)",
              borderBottom: "1px solid var(--border)",
              background:
                day && new Date(year, month, day).toDateString() === now.toDateString()
                  ? "var(--accent-soft)"
                  : undefined,
            }}
          >
            {day ? (
              <>
                <div className="tiny faint mono" style={{ marginBottom: 4 }}>
                  {day}
                </div>
                {(byDay.get(day) ?? []).slice(0, 3).map((e, n) => (
                  <div
                    key={n}
                    className="tiny"
                    style={{
                      marginBottom: 3,
                      padding: "3px 5px",
                      borderRadius: 5,
                      background: e.kind === "appt" ? "var(--warn-soft)" : "var(--surface-2)",
                      color: e.kind === "appt" ? "var(--warn)" : "var(--text)",
                      whiteSpace: "nowrap",
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                    }}
                    title={`${e.time} · ${e.label}`}
                  >
                    {e.time} {e.label}
                  </div>
                ))}
                {(byDay.get(day)?.length ?? 0) > 3 ? (
                  <div className="tiny faint">+{(byDay.get(day)!.length - 3)} more</div>
                ) : null}
              </>
            ) : null}
          </div>
        ))}
      </div>

      <div className="inline small muted" style={{ marginTop: 14 }}>
        <span className="badge">post</span>
        <span className="badge badge-warn">appointment</span>
      </div>
    </>
  );
}
