import assert from "node:assert/strict";
import test from "node:test";

// Audit C4: email-verification tokens are signed, self-contained and tamper-proof.
process.env.AUTH_SECRET = process.env.AUTH_SECRET ?? "unit-test-secret-unit-test-secret";

test("email verify token round-trips and rejects tampering", async () => {
  const { createEmailVerifyToken, readEmailVerifyToken } = await import("../lib/auth");
  const id = "11111111-1111-1111-1111-111111111111";

  const token = createEmailVerifyToken(id);
  assert.equal(readEmailVerifyToken(token), id, "a valid token resolves to the user id");

  // Tampered payload → rejected.
  const [uid, exp] = token.split(".");
  assert.equal(readEmailVerifyToken(`${uid}.${exp}.deadbeef`), null, "a forged signature is rejected");
  assert.equal(readEmailVerifyToken("22222222.1.abc"), null, "a mismatched user id is rejected");

  // Altering the expiry invalidates the signature (so a past expiry can't be forged).
  const altered = createEmailVerifyToken(id).replace(/\.\d+\./, ".1.");
  assert.equal(readEmailVerifyToken(altered), null, "an altered expiry is rejected");
});
