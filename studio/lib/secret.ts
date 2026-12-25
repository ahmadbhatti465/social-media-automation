import crypto from "node:crypto";

/**
 * The signing secret. In production a missing or placeholder value is fatal:
 * a known secret makes every session cookie and signed link forgeable, so we
 * refuse to sign with one rather than fall back to a public default.
 */
function authSecret(): string {
  const s = process.env.AUTH_SECRET;
  const weak =
    !s ||
    s.length < 16 ||
    s === "dev-only-secret-change-me" ||
    s.includes("change_me") ||
    s.includes("change-me") ||
    s.includes("dev_only");
  if (weak) {
    if (process.env.NODE_ENV === "production") {
      throw new Error("AUTH_SECRET must be set to a strong (16+ char) value in production");
    }
    return s || "dev-only-secret-change-me";
  }
  return s;
}

export const sign = (payload: string): string => crypto.createHmac("sha256", authSecret()).update(payload).digest("base64url");

export function signatureOk(payload: string, sig: string): boolean {
  const expected = Buffer.from(sign(payload)), given = Buffer.from(sig || "");
  return expected.length === given.length && crypto.timingSafeEqual(expected, given);
}
