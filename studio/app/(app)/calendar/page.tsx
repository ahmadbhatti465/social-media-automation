import Link from "next/link";

import { requireUser } from "@/lib/auth";
import { fmtTime, titleCase } from "@/lib/format";
import { localeFor } from "@/lib/locale";
import {
  listAppointments,
  listContent,
  resolveClient,
} from "@/lib/queries";
import { localTime } from "@/lib/time";
import { ChevronLeft, ChevronRight } from "../components/icons";

export const dynamic = "force-dynamic";

export default async function CalendarPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const user = await requireUser();
  const client = await resolveClient(user);
  const sp = await searchParams;

  // Days are the workspace's days: a post at 23:00 in Dubai belongs to that date there.
  const today = localTime(new Date(), client.timezone);
  const picked = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(sp.month ?? "");
  const year = picked ? Number(picked[1]) : today.year;
  const month = (picked ? Number(picked[2]) : today.month) - 1;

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
    const d = localTime(new Date(item.scheduled_at), client.timezone);
    if (d.year !== year || d.month !== month + 1) continue;
    push(d.day, {
      label: item.hook || titleCase(item.type),
      kind: "post",
      time: fmtTime(item.scheduled_at, client),
    });
  }
  for (const a of appointments) {
    const d = localTime(new Date(a.slot_at), client.timezone);
    if (d.year !== year || d.month !== month + 1) continue;
    push(d.day, {
      label: `${a.contact_name || "Lead"} · ${titleCase(a.type)}`,
      kind: "appt",
      time: fmtTime(a.slot_at, client),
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
          <p>
            Content and appointments in {first.toLocaleString(localeFor(client.country), { month: "long", year: "numeric" })}.
          </p>
        </div>
        <div className="actions">
          <Link className="btn" href={`/calendar?month=${key(prev)}`}>
            <ChevronLeft size={14} />
            Previous
          </Link>
          <Link className="btn" href="/calendar">
            Today
          </Link>
          <Link className="btn" href={`/calendar?month=${key(next)}`}>
            Next
            <ChevronRight size={12} />
          </Link>
        </div>
      </div>

      <div className="card reveal delay-150">
        <div className="cal-scroll" tabIndex={0} role="region" aria-label="Month view">
          <div className="cal">
            {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d) => (
              <div key={d} className="cal-dow">{d}</div>
            ))}
            {cells.map((day, i) => {
              const isToday = day && day === today.day && month + 1 === today.month && year === today.year;
              const entries = day ? (byDay.get(day) ?? []) : [];
              return (
                <div key={i} className={`cal-day${day ? "" : " out"}${isToday ? " today" : ""}`}>
                  {day ? (
                    <>
                      <span className="cal-num">{day}</span>
                      {entries.slice(0, 3).map((e, n) => (
                        <div key={n} className={`cal-entry${e.kind === "appt" ? " appt" : ""}`} title={`${e.time} · ${e.label}`}>
                          {e.time} {e.label}
                        </div>
                      ))}
                      {entries.length > 3 ? <div className="tiny faint">+{entries.length - 3} more</div> : null}
                    </>
                  ) : null}
                </div>
              );
            })}
          </div>
        </div>
      </div>

      <div className="inline small muted" style={{ marginTop: 14 }}>
        <span className="badge badge-accent">Post</span>
        <span className="badge badge-warn">Appointment</span>
      </div>
    </>
  );
}
