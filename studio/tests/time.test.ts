import assert from "node:assert/strict";
import test from "node:test";

import { isTask, nextRun, TASKS, tooLate, type TaskName } from "../lib/automation/schedule";
import { postTime } from "../lib/goals/timing";
import { availableSlots } from "../lib/leads";
import { fromLocalInput, isTimeZone, localTime, timeOfDay, toLocalInput, zonedTime } from "../lib/time";

const iso = (d: Date) => d.toISOString();

test("9:00 is 9:00 in London, Dubai and New York, in winter and in summer", () => {
  const nine = (month: number, tz: string) => iso(zonedTime({ year: 2026, month, day: 15, hour: 9 }, tz));
  assert.equal(nine(1, "Europe/London"), "2026-01-15T09:00:00.000Z");
  assert.equal(nine(7, "Europe/London"), "2026-07-15T08:00:00.000Z");
  assert.equal(nine(1, "Asia/Dubai"), "2026-01-15T05:00:00.000Z");
  assert.equal(nine(7, "Asia/Dubai"), "2026-07-15T05:00:00.000Z");
  assert.equal(nine(1, "America/New_York"), "2026-01-15T14:00:00.000Z");
  assert.equal(nine(7, "America/New_York"), "2026-07-15T13:00:00.000Z");
  assert.equal(nine(1, "Asia/Kolkata"), "2026-01-15T03:30:00.000Z");
});

test("clock changes: 9:00 on the day itself, a skipped time and a repeated time", () => {
  const ny = "America/New_York";
  assert.equal(iso(zonedTime({ year: 2026, month: 3, day: 8, hour: 9 }, ny)), "2026-03-08T13:00:00.000Z");
  assert.equal(iso(zonedTime({ year: 2026, month: 11, day: 1, hour: 9 }, ny)), "2026-11-01T14:00:00.000Z");
  assert.equal(iso(zonedTime({ year: 2026, month: 3, day: 8, hour: 2, minute: 30 }, ny)), "2026-03-08T07:30:00.000Z", "2:30 does not exist: 3:30");
  assert.equal(iso(zonedTime({ year: 2026, month: 11, day: 1, hour: 1, minute: 30 }, ny)), "2026-11-01T05:30:00.000Z", "1:30 happens twice: the first");
  assert.equal(iso(zonedTime({ year: 2026, month: 3, day: 29, hour: 9 }, "Europe/London")), "2026-03-29T08:00:00.000Z");
});

test("the date follows the workspace, also across midnight and month ends", () => {
  const late = new Date("2026-01-31T21:30:00Z");
  assert.deepEqual(localTime(late, "Asia/Dubai"), { year: 2026, month: 2, day: 1, hour: 1, minute: 30, weekday: 0 });
  assert.equal(timeOfDay(late, "Asia/Dubai"), "morning");
  assert.equal(timeOfDay(late, "Europe/London"), "evening");
  assert.equal(localTime(new Date("2026-01-15T00:00:00Z"), "UTC").hour, 0, "midnight is 0, never 24");
  assert.ok(isTimeZone("Asia/Dubai") && !isTimeZone("Mars/Base") && !isTimeZone(""));
});

test("form values survive a round trip in the workspace's time", () => {
  const at = new Date("2026-07-15T08:00:00Z");
  for (const tz of ["Europe/London", "Asia/Dubai", "America/New_York"]) assert.equal(iso(fromLocalInput(toLocalInput(at, tz), tz)!), iso(at));
  assert.equal(iso(fromLocalInput("2026-07-15T09:00:00", "Europe/London")!), iso(at));
  assert.equal(iso(fromLocalInput("2026-07-15T08:00:00.000Z", "Asia/Dubai")!), iso(at), "a time with an offset keeps it");
  assert.equal(fromLocalInput("", "UTC"), null);
  assert.equal(fromLocalInput("soon", "UTC"), null);
});

test("campaign posts go out at the planned clock hour", () => {
  const plan = [{ dayOffset: 0, hour: 9 }, { dayOffset: 2, hour: 17 }];
  const times = (start: string, tz: string) => plan.map((p) => iso(postTime(new Date(start), tz, plan, p)));
  // Launched at 06:00 in Dubai: today at 9.
  assert.deepEqual(times("2026-01-15T02:00:00Z", "Asia/Dubai"), ["2026-01-15T05:00:00.000Z", "2026-01-17T13:00:00.000Z"]);
  // Launched at 15:00 in Dubai: 9:00 has passed, so the whole plan moves a day.
  assert.deepEqual(times("2026-01-15T11:00:00Z", "Asia/Dubai"), ["2026-01-16T05:00:00.000Z", "2026-01-18T13:00:00.000Z"]);
  // Over the London clock change (29 March) the hour stays put.
  assert.deepEqual(times("2026-03-27T06:00:00Z", "Europe/London"), ["2026-03-27T09:00:00.000Z", "2026-03-29T16:00:00.000Z"]);
});

test("schedules: the next run is in the workspace's time, strictly later, on the right day", () => {
  const thursday = new Date("2026-01-15T12:00:00Z");
  assert.equal(iso(nextRun("report", "Europe/London", thursday)), "2026-01-19T08:00:00.000Z");
  assert.equal(iso(nextRun("report", "Asia/Dubai", thursday)), "2026-01-19T04:00:00.000Z");
  assert.equal(iso(nextRun("produce", "America/New_York", thursday)), "2026-01-15T12:30:00.000Z");
  const slot = nextRun("report", "Asia/Dubai", thursday);
  assert.equal(iso(nextRun("report", "Asia/Dubai", slot)), "2026-01-26T04:00:00.000Z", "never the same slot twice");
  for (const task of Object.keys(TASKS) as TaskName[]) for (const tz of ["Pacific/Auckland", "America/Los_Angeles"]) assert.ok(nextRun(task, tz, thursday) > thursday);
  assert.throws(() => nextRun("report", "Mars/Base", thursday));
  assert.ok(!isTask("constructor"));
});

test("schedules: calls stay inside weekdays 08:00-20:00, and a missed run is not made up at night", () => {
  let at = new Date("2026-01-14T00:00:00Z");
  for (let i = 0; i < 700; i++) {
    at = nextRun("calls", "Asia/Dubai", at);
    const l = localTime(at, "Asia/Dubai");
    assert.ok(l.weekday >= 1 && l.weekday <= 5 && l.hour >= 8 && l.hour < 20, iso(at));
  }
  const slot = new Date("2026-01-15T05:00:00Z");
  assert.ok(!tooLate("calls", slot, new Date(slot.getTime() + 60_000)));
  assert.ok(tooLate("calls", slot, new Date(slot.getTime() + 10 * 60_000)));
  assert.ok(tooLate("reactivation", slot, new Date(slot.getTime() + 12 * 36e5)));
});

test("booking slots are weekday hours in the workspace's time", () => {
  for (const timezone of ["Asia/Dubai", "America/New_York", "Pacific/Auckland"]) {
    const slots = availableSlots({ timezone }, 9, new Date("2026-03-05T22:00:00Z"));
    assert.equal(slots.length, 9);
    for (const s of slots) {
      const l = localTime(s, timezone);
      assert.ok([10, 14, 16].includes(l.hour) && l.minute === 0 && l.weekday >= 1 && l.weekday <= 5, `${timezone} ${iso(s)}`);
    }
  }
});

test("late posts take a free slot, and those on time keep theirs", async () => {
  const { nextSlot } = await import("../lib/goals/timing");
  const at = (s: string) => new Date(s), tz = "America/New_York", now = at("2027-03-13T20:00:00Z"); // Saturday 15:00, the night before the clocks change
  const iso = (d: Date) => d.toISOString();
  assert.equal(iso(nextSlot(at("2027-03-14T14:00:00Z"), tz, [], now)), "2027-03-14T14:00:00.000Z");
  assert.equal(iso(nextSlot(at("2027-03-13T19:00:00Z"), tz, [], now)), "2027-03-13T20:05:00.000Z", "an hour late: in a few minutes");
  assert.equal(iso(nextSlot(at("2027-03-10T14:30:00Z"), tz, [], now)), "2027-03-14T13:30:00.000Z", "days late: the same clock hour, 09:30, next day");
  assert.equal(iso(nextSlot(at("2027-03-10T14:30:00Z"), tz, [at("2027-03-14T14:00:00Z")], now)), "2027-03-15T13:30:00.000Z", "not next to another post");
  assert.equal(iso(nextSlot(at("2027-03-13T19:00:00Z"), tz, [at("2027-03-13T21:00:00Z")], now)), "2027-03-14T18:00:00.000Z");
});
