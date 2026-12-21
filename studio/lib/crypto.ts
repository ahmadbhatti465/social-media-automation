import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

/** AES-256-GCM envelope: "v<keyVersion>:<iv>:<tag>:<ciphertext>" (base64url parts). */
function keyFor(version: number): Buffer {
  const raw = process.env[version === 1 ? "TOKEN_ENC_KEY" : `TOKEN_ENC_KEY_V${version}`];
  if (!raw) {
    if (process.env.NODE_ENV === "production") throw new Error("TOKEN_ENC_KEY is required in production");
    return createHash("sha256").update("dev-only-token-key").digest();
  }
  // Accept 32-byte base64/hex or any passphrase (hashed to 32 bytes).
  const buf = /^[0-9a-f]{64}$/i.test(raw) ? Buffer.from(raw, "hex") : Buffer.from(raw, "base64");
  return buf.length === 32 ? buf : createHash("sha256").update(raw).digest();
}

export const CURRENT_KEY_VERSION = 1;

export function encryptSecret(plain: string, version = CURRENT_KEY_VERSION): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", keyFor(version), iv);
  const ct = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return `v${version}:${iv.toString("base64url")}:${c.getAuthTag().toString("base64url")}:${ct.toString("base64url")}`;
}

export function decryptSecret(envelope: string): string {
  const [v, iv, tag, ct] = envelope.split(":");
  const version = Number(v?.slice(1));
  if (!version || !iv || !tag || !ct) throw new Error("malformed secret envelope");
  const d = createDecipheriv("aes-256-gcm", keyFor(version), Buffer.from(iv, "base64url"));
  d.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([d.update(Buffer.from(ct, "base64url")), d.final()]).toString("utf8");
}
