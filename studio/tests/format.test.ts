import assert from "node:assert/strict";
import test from "node:test";

import {
  cx,
  duration,
  initials,
  money,
  num,
  titleCase,
  truncate,
} from "../lib/format";

test("money renders whole dollars", () => {
  assert.equal(money(629000), "$629,000");
  assert.equal(money("1250.4"), "$1,250");
  assert.equal(money(null), "$0");
});

test("num uses thousands separators", () => {
  assert.equal(num(18400), "18,400");
  assert.equal(num(undefined), "0");
});

test("duration is human readable", () => {
  assert.equal(duration(0), "0s");
  assert.equal(duration(42), "42s");
  assert.equal(duration(158), "2m 38s");
  assert.equal(duration(-5), "0s");
});

test("titleCase splits snake_case and capitalizes", () => {
  assert.equal(titleCase("pending_approval"), "Pending Approval");
  assert.equal(titleCase("just sold"), "Just Sold");
});

test("truncate cuts to length with an ellipsis", () => {
  assert.equal(truncate("short", 10), "short");
  assert.equal(truncate("this is a long sentence", 10), "this is a…");
});

test("initials takes the first two words", () => {
  assert.equal(initials("Jordan Ellis"), "JE");
  assert.equal(initials("madonna"), "M");
  assert.equal(initials(null), "?");
});

test("cx joins truthy class names", () => {
  assert.equal(cx("a", false, null, "b", undefined), "a b");
});
