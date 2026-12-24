import assert from "node:assert/strict";
import test from "node:test";

import { areaCodeTimezone, isStopKeyword, quietHoursOk } from "../lib/twilio";

// Audit H4: quiet hours fail closed and follow the recipient's local time.
test("quietHoursOk fails closed on an unknown or empty timezone", () => {
  assert.equal(quietHoursOk(""), false, "empty tz is blocked");
  assert.equal(quietHoursOk("Not/AZone"), false, "invalid tz is blocked");
  // 2pm UTC is inside 8–20 in UTC, outside in some zones.
  const t = new Date("2026-06-15T14:00:00Z");
  assert.equal(quietHoursOk("UTC", t), true, "2pm local is allowed");
  const midnight = new Date("2026-06-15T05:00:00Z"); // 12am US Central
  assert.equal(quietHoursOk("America/Chicago", midnight), false, "midnight is blocked");
});

test("areaCodeTimezone maps NANP area codes to their zone", () => {
  assert.equal(areaCodeTimezone("+13125551212"), "America/Chicago", "312 → Central");
  assert.equal(areaCodeTimezone("(213) 555-1212"), "America/Los_Angeles", "213 → Pacific");
  assert.equal(areaCodeTimezone("+447700900000"), "", "non-NANP → unknown");
  assert.equal(areaCodeTimezone("+19995551212"), "", "unlisted code → unknown");
});

test("isStopKeyword recognises CTIA opt-out words", () => {
  for (const w of ["STOP", "stop", " Stop ", "UNSUBSCRIBE", "cancel", "QUIT", "End", "optout"]) {
    assert.equal(isStopKeyword(w), true, `${w} is an opt-out`);
  }
  for (const w of ["hello", "stop by later", "please continue"]) {
    assert.equal(isStopKeyword(w), false, `${w} is not an opt-out`);
  }
});
