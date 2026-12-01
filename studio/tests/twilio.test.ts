import assert from "node:assert/strict";
import test from "node:test";

import { quietHoursOk, toE164 } from "../lib/twilio";

test("toE164 normalizes US numbers", () => {
  assert.equal(toE164("(512) 555-0142"), "+15125550142");
  assert.equal(toE164("512.555.0142"), "+15125550142");
  assert.equal(toE164("1 512 555 0142"), "+15125550142");
  assert.equal(toE164("+1 (512) 555-0142"), "+15125550142");
});

test("toE164 leaves empty input empty", () => {
  assert.equal(toE164(""), "");
  assert.equal(toE164("   "), "");
});

test("quiet hours: 9am Central is allowed, 1am is not", () => {
  // 2026-06-01 is CDT (UTC-5).
  const nineAm = new Date("2026-06-01T14:00:00.000Z");
  const oneAm = new Date("2026-06-01T06:00:00.000Z");
  assert.equal(quietHoursOk("America/Chicago", nineAm), true);
  assert.equal(quietHoursOk("America/Chicago", oneAm), false);
});

test("quiet hours boundaries are 8am inclusive and 8pm exclusive", () => {
  assert.equal(quietHoursOk("America/Chicago", new Date("2026-06-01T13:00:00.000Z")), true);
  assert.equal(quietHoursOk("America/Chicago", new Date("2026-06-02T01:00:00.000Z")), false);
});
