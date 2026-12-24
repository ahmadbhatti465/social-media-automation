import assert from "node:assert/strict";
import test from "node:test";

import { isPrivateIp } from "../lib/runtime/safe-http";

// Audit M2: IPv6 canonicalisation — mapped/compat forms must not smuggle a
// private IPv4 past the guard.
test("isPrivateIp catches IPv6-embedded private IPv4 (mapped and hex)", () => {
  assert.equal(isPrivateIp("::1"), true);
  assert.equal(isPrivateIp("::ffff:127.0.0.1"), true, "dotted mapped loopback");
  assert.equal(isPrivateIp("::ffff:7f00:1"), true, "hex mapped loopback 127.0.0.1");
  assert.equal(isPrivateIp("::ffff:a9fe:1"), true, "hex mapped 169.254.0.1 link-local");
  assert.equal(isPrivateIp("::ffff:0a00:1"), true, "hex mapped 10.0.0.1");
  assert.equal(isPrivateIp("fd00::1"), true, "unique-local");
  assert.equal(isPrivateIp("fe80::1"), true, "link-local");
  // Public addresses stay allowed.
  assert.equal(isPrivateIp("8.8.8.8"), false);
  assert.equal(isPrivateIp("::ffff:8.8.8.8"), false, "mapped public is fine");
  assert.equal(isPrivateIp("2606:4700:4700::1111"), false, "public v6");
});

// Audit M8: media-key traversal is rejected by the storage layer. We exercise it
// through localPathFor, which resolves and containment-checks the key.
test("storage rejects traversal and absolute media keys", async () => {
  const { localPathFor } = await import("../lib/storage");
  assert.doesNotThrow(() => localPathFor("abc/def.jpg"), "a normal key resolves");
  for (const bad of ["../etc/passwd", "a/../../x", "/etc/passwd", "a\\b", "a/./b/../../../c", ""]) {
    assert.throws(() => localPathFor(bad), /invalid media key/, `rejects ${JSON.stringify(bad)}`);
  }
});
