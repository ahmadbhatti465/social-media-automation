import crypto from "node:crypto";
import path from "node:path";

import { fail, json } from "@/lib/api-auth";
import { getSessionUser } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { putObject } from "@/lib/storage";

const MAX_BYTES = 20 * 1024 * 1024;
const ALLOWED = new Map([
  ["image/jpeg", "jpg"],
  ["image/png", "png"],
  ["image/webp", "webp"],
  ["video/mp4", "mp4"],
]);

function matchesMagic(ext: string, b: Buffer): boolean {
  switch (ext) {
    case "jpg":
      return b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
    case "png":
      return b.length > 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    case "webp":
      return b.length > 12 && b.subarray(0, 4).toString() === "RIFF" && b.subarray(8, 12).toString() === "WEBP";
    case "mp4":
      return b.length > 12 && b.subarray(4, 8).toString() === "ftyp";
    default:
      return false;
  }
}

export async function POST(req: Request) {
  const user = await getSessionUser();
  if (!user) return fail("not signed in", 401);
  if (!can(user.role, "edit")) return fail("your role cannot upload files", 403);

  const form = await req.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File)) return fail("no file");

  const ext = ALLOWED.get(file.type);
  if (!ext) return fail(`unsupported type ${file.type}`);
  if (file.size > MAX_BYTES) return fail("file too large (20MB max)");

  const buffer = Buffer.from(await file.arrayBuffer());
  // The declared type is client-controlled: confirm the bytes really are that type.
  if (!matchesMagic(ext, buffer)) return fail("file content does not match its type");
  // The stored extension comes from the verified type, never from the filename.
  const base = path
    .basename(file.name || "upload", path.extname(file.name || ""))
    .replace(/[^a-zA-Z0-9_-]/g, "-")
    .slice(0, 60);
  const key = `uploads/${new Date().toISOString().slice(0, 7)}/${crypto.randomUUID()}-${base}.${ext}`;

  await putObject(key, buffer, file.type);
  return json({ key, size: buffer.length });
}
