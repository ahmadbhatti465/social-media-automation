import assert from "node:assert/strict";
import test from "node:test";

import {
  hashPassword,
  needsRehash,
  validatePassword,
  verifyPassword,
} from "../lib/password";

test("password hashes are salted and verify correctly", async () => {
  const one = await hashPassword("correct horse 42");
  const two = await hashPassword("correct horse 42");

  assert.match(one, /^scrypt\$\d+\$\d+\$\d+\$[^$]+\$[^$]+$/);
  assert.notEqual(one, two, "each hash must use a fresh salt");
  assert.equal(await verifyPassword("correct horse 42", one), true);
  assert.equal(await verifyPassword("wrong horse 42", one), false);
});

test("verification fails closed for malformed or missing hashes", async () => {
  assert.equal(await verifyPassword("anything", null), false);
  assert.equal(await verifyPassword("anything", ""), false);
  assert.equal(await verifyPassword("anything", "not-a-hash"), false);
  assert.equal(await verifyPassword("anything", "scrypt$0$0$0$bad$bad"), false);
});

test("current hashes do not need a rehash", async () => {
  const hash = await hashPassword("fresh password 9");
  assert.equal(needsRehash(hash), false);
  assert.equal(needsRehash("scrypt$2$1$1$abc$def"), true);
  assert.equal(needsRehash(null), true);
});

test("password rules accept a normal strong password", () => {
  assert.equal(validatePassword("demo1234").ok, true);
  assert.equal(validatePassword("long-enough-passphrase-9").ok, true);
});

test("password rules reject short, letter-only and number-only values", () => {
  assert.equal(validatePassword("").ok, false);
  assert.equal(validatePassword("abc123").ok, false);
  assert.equal(validatePassword("passwordonly").ok, false);
  assert.equal(validatePassword("12345678").ok, false);
  assert.equal(validatePassword(" demo1234").ok, false);
});
