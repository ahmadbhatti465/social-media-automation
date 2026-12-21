import assert from "node:assert/strict";
import test from "node:test";

import {
  generateKey,
  hasScope,
  hashKey,
  normalizeScopes,
  parseKey,
  verifyKeyHash,
} from "../lib/api-keys";
import { assignableRoles, can, hasRole } from "../lib/rbac";

test("role hierarchy: viewer is read-only, approver can approve", () => {
  assert.ok(can("viewer", "view"));
  assert.ok(!can("viewer", "edit"));
  assert.ok(!can("editor", "approve"));
  assert.ok(can("approver", "approve"));
  assert.ok(can("client", "approve"), "legacy client acts as approver");
  assert.ok(!can("approver", "manage_keys"));
  assert.ok(can("admin", "manage_keys"));
  assert.ok(!can("admin", "manage_billing"));
  assert.ok(can("owner", "manage_billing"));
});

test("unknown / missing roles have no access", () => {
  assert.ok(!hasRole(undefined, "viewer"));
  assert.ok(!hasRole("root", "viewer"));
});

test("assignable roles are strictly below the inviter", () => {
  assert.deepEqual(assignableRoles("owner"), ["admin", "approver", "editor", "viewer"]);
  assert.deepEqual(assignableRoles("admin"), ["approver", "editor", "viewer"]);
  assert.deepEqual(assignableRoles("viewer"), []);
});

test("generated keys parse, hash and verify; tampering fails", () => {
  const g = generateKey();
  assert.equal(parseKey(g.key)?.prefix, g.prefix);
  assert.ok(verifyKeyHash(g.key, g.hash));
  assert.ok(!verifyKeyHash(g.key + "x", g.hash));
  assert.equal(g.hash, hashKey(g.key));
  assert.notEqual(generateKey().key, g.key);
});

test("non-tenant strings are not parsed as keys", () => {
  assert.equal(parseKey("legacy_studio_key"), null);
  assert.equal(parseKey("gk_short_abc"), null);
});

test("scopes: write implies read, unknown scopes dropped", () => {
  assert.ok(hasScope(["write"], "read"));
  assert.ok(!hasScope(["read"], "write"));
  assert.ok(!hasScope(["read"], "approve"));
  assert.deepEqual(normalizeScopes(["bogus"]), ["read"]);
  assert.deepEqual(normalizeScopes(["read", "read", "write"]), ["read", "write"]);
});
