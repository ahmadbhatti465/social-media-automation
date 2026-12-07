import crypto from "node:crypto";
import { promisify } from "node:util";

/**
 * Password hashing for Studio accounts.
 *
 * scrypt is built into Node, so there is no native dependency to compile. Each
 * hash carries its own salt and parameters, which lets us raise the cost factor
 * later and transparently rehash on the next successful sign-in.
 */

const scrypt = promisify(crypto.scrypt) as (
  password: string | Buffer,
  salt: string | Buffer,
  keylen: number,
  options: crypto.ScryptOptions,
) => Promise<Buffer>;

const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const KEY_LENGTH = 64;
const SALT_BYTES = 16;
const MAX_PASSWORD_LENGTH = 128;

export const PASSWORD_MIN_LENGTH = 8;

export interface PasswordCheck {
  ok: boolean;
  message?: string;
}

/** Enforce a sensible minimum without turning signup into a puzzle. */
export function validatePassword(password: string): PasswordCheck {
  if (!password) return { ok: false, message: "Enter a password." };
  if (password.length < PASSWORD_MIN_LENGTH) {
    return {
      ok: false,
      message: `Use at least ${PASSWORD_MIN_LENGTH} characters.`,
    };
  }
  if (password.length > MAX_PASSWORD_LENGTH) {
    return { ok: false, message: "That password is too long." };
  }
  if (!/[A-Za-z]/.test(password) || !/[0-9]/.test(password)) {
    return { ok: false, message: "Include at least one letter and one number." };
  }
  if (/^\s|\s$/.test(password)) {
    return { ok: false, message: "Do not start or end the password with a space." };
  }
  return { ok: true };
}

function scryptOptions(n = SCRYPT_N, r = SCRYPT_R, p = SCRYPT_P) {
  return { N: n, r, p, maxmem: 64 * 1024 * 1024 };
}

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(SALT_BYTES);
  const key = await scrypt(password, salt, KEY_LENGTH, scryptOptions());
  return [
    "scrypt",
    SCRYPT_N,
    SCRYPT_R,
    SCRYPT_P,
    salt.toString("base64url"),
    key.toString("base64url"),
  ].join("$");
}

function parseHash(stored: string) {
  const parts = stored.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return null;
  const n = Number(parts[1]);
  const r = Number(parts[2]);
  const p = Number(parts[3]);
  if (!Number.isInteger(n) || !Number.isInteger(r) || !Number.isInteger(p)) return null;
  if (n <= 0 || r <= 0 || p <= 0) return null;
  return { n, r, p, salt: parts[4], hash: parts[5] };
}

/**
 * Constant-time password verification. Returns false instead of throwing for
 * malformed or missing hashes so callers cannot distinguish account states.
 */
export async function verifyPassword(
  password: string,
  stored: string | null | undefined,
): Promise<boolean> {
  if (!stored || password.length > MAX_PASSWORD_LENGTH) return false;
  const parsed = parseHash(stored);
  if (!parsed) return false;

  try {
    const expected = Buffer.from(parsed.hash, "base64url");
    const actual = await scrypt(
      password,
      Buffer.from(parsed.salt, "base64url"),
      expected.length,
      scryptOptions(parsed.n, parsed.r, parsed.p),
    );
    if (actual.length !== expected.length) return false;
    return crypto.timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

/** True when the stored hash was made with older/weaker parameters. */
export function needsRehash(stored: string | null | undefined): boolean {
  const parsed = stored ? parseHash(stored) : null;
  if (!parsed) return true;
  return (
    parsed.n !== SCRYPT_N ||
    parsed.r !== SCRYPT_R ||
    parsed.p !== SCRYPT_P
  );
}
