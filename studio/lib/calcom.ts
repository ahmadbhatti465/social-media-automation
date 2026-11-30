const KEY = process.env.CALCOM_API_KEY || "";
const EVENT_TYPE = process.env.CALCOM_EVENT_TYPE_ID || "";

export const CALCOM_MOCK = process.env.MOCK_MODE === "true" || !KEY || !EVENT_TYPE;

export function bookingUrl(clientSlug: string): string {
  const base = process.env.CALCOM_BOOKING_URL || "";
  if (base) return `${base.replace(/\/$/, "")}?utm_source=studio&utm_campaign=${clientSlug}`;
  return `/api/bookings/${clientSlug}`;
}

export async function createBooking(input: {
  start: string;
  name: string;
  email: string;
  notes?: string;
  timezone?: string;
}): Promise<{ id: string; mode: "mock" | "live" }> {
  if (CALCOM_MOCK) {
    const id = `mock-booking-${Math.random().toString(36).slice(2, 10)}`;
    console.info(`[calcom:mock] ${input.name} @ ${input.start} -> ${id}`);
    return { id, mode: "mock" };
  }

  const res = await fetch("https://api.cal.com/v2/bookings", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${KEY}`,
      "Content-Type": "application/json",
      "cal-api-version": "2024-08-13",
    },
    body: JSON.stringify({
      start: input.start,
      eventTypeId: Number(EVENT_TYPE),
      attendee: {
        name: input.name,
        email: input.email,
        timeZone: input.timezone || "America/Chicago",
        language: "en",
      },
      metadata: { notes: input.notes || "" },
    }),
  });
  if (!res.ok) throw new Error(`Cal.com booking failed: ${res.status} ${await res.text()}`);
  const data = (await res.json()) as { data?: { id?: string | number } };
  return { id: String(data.data?.id ?? ""), mode: "live" };
}
