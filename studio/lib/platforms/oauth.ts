import crypto from "node:crypto";

const secret = () => {
  const s = process.env.AUTH_SECRET;
  if (!s && process.env.NODE_ENV === "production") throw new Error("AUTH_SECRET is required");
  return s || "dev-only-secret-change-me";
};

const b64 = (b: Buffer | string) => Buffer.from(b).toString("base64url");
const mac = (data: string) => crypto.createHmac("sha256", secret()).update(`oauth-state:${data}`).digest("base64url");

export interface OAuthState { clientId: string; userId: string; platform: string; nonce: string; exp: number }

export function signState(s: OAuthState): string {
  const body = b64(JSON.stringify(s));
  return `${body}.${mac(body)}`;
}

export function verifyState(token: string, now = Date.now()): OAuthState | null {
  const [body, sig] = token.split(".");
  if (!body || !sig) return null;
  const want = mac(body);
  if (sig.length !== want.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(want))) return null;
  try {
    const s = JSON.parse(Buffer.from(body, "base64url").toString()) as OAuthState;
    return s.exp > now ? s : null;
  } catch { return null; }
}

export function newPkce() {
  const verifier = crypto.randomBytes(32).toString("base64url");
  return { verifier, challenge: crypto.createHash("sha256").update(verifier).digest("base64url") };
}

export const newNonce = () => crypto.randomBytes(16).toString("base64url");

export function redirectUri(platform: string): string {
  const base = (process.env.APP_URL || "http://localhost:3000").replace(/\/$/, "");
  return `${base}/api/oauth/${platform}/callback`;
}

export const cookieName = (platform: string) => `oauth_${platform}`;
