import { PlatformError } from "./types";

const OK_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"];
const MAX_BYTES = 8 * 1024 * 1024;

function allowedOrigins(): string[] {
  return [process.env.APP_URL, process.env.S3_PUBLIC_URL]
    .filter(Boolean)
    .map((u) => { try { return new URL(u!).origin; } catch { return ""; } })
    .filter(Boolean);
}

/** Downloads one of our own media files for upload to a platform. Returns null if unusable (e.g. SVG placeholder). */
export async function fetchOwnImage(url: string): Promise<{ buffer: Buffer; type: string } | null> {
  let u: URL;
  try { u = new URL(url); } catch { return null; }
  if (!allowedOrigins().includes(u.origin)) return null; // never fetch arbitrary hosts (SSRF)
  const res = await fetch(u, { signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new PlatformError(`could not read media (${res.status})`);
  const type = (res.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
  if (!OK_TYPES.includes(type)) return null;
  const buffer = Buffer.from(await res.arrayBuffer());
  if (buffer.length > MAX_BYTES) return null;
  return { buffer, type };
}
