import fs from "node:fs/promises";
import path from "node:path";

import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

const endpoint = process.env.S3_ENDPOINT || "";
const bucket = process.env.S3_BUCKET || "media";
const region = process.env.S3_REGION || "us-east-1";
const publicBase = (process.env.S3_PUBLIC_URL || "").replace(/\/$/, "");
const localDir =
  process.env.MEDIA_DIR ||
  process.env.LOCAL_MEDIA_DIR ||
  path.join(process.cwd(), ".data", "media");

const useS3 =
  (process.env.STORAGE_DRIVER || "").toLowerCase() === "s3" || Boolean(endpoint);

let client: S3Client | null = null;
function s3(): S3Client {
  if (!endpoint) {
    throw new Error("STORAGE_DRIVER=s3 requires S3_ENDPOINT");
  }
  if (!client) {
    const accessKeyId = process.env.S3_ACCESS_KEY || "";
    const secretAccessKey = process.env.S3_SECRET_KEY || "";
    if (process.env.NODE_ENV === "production" && (!accessKeyId || !secretAccessKey)) {
      throw new Error("S3_ACCESS_KEY / S3_SECRET_KEY must be set in production");
    }
    client = new S3Client({
      endpoint,
      region,
      forcePathStyle: true,
      credentials: {
        accessKeyId: accessKeyId || "minioadmin",
        secretAccessKey: secretAccessKey || "minioadmin",
      },
    });
  }
  return client;
}

export function storageMode(): "s3" | "local" {
  return useS3 ? "s3" : "local";
}

/**
 * Audit M8: media keys come from request paths (/api/media/<key>), so a key must
 * never be able to traverse out of the store. Rejects absolute paths, backslashes,
 * NUL, over-long keys and any "." / ".." segment. Keys we mint look like
 * "<clientId>/<uuid>.<ext>".
 */
function assertSafeKey(key: string): void {
  if (!key || typeof key !== "string" || key.length > 512) throw new Error("invalid media key");
  if (/[\\\0]/.test(key) || key.startsWith("/")) throw new Error("invalid media key");
  if (key.split("/").some((seg) => seg === "" || seg === "." || seg === "..")) throw new Error("invalid media key");
}

/** Resolves a local key to an absolute path, confirming it stays inside localDir. */
function safeLocalPath(key: string): string {
  assertSafeKey(key);
  const root = path.resolve(localDir);
  const target = path.resolve(root, key);
  if (target !== root && !target.startsWith(root + path.sep)) throw new Error("invalid media key");
  return target;
}

/**
 * Absolute URL for an asset. Social platforms fetch media from their own
 * servers, so a relative path would fail at publish time; prefix with APP_URL
 * when we serve media ourselves.
 */
export function mediaUrl(key: string | null | undefined): string {
  if (!key) return "";
  if (key.startsWith("http://") || key.startsWith("https://")) return key;
  if (useS3 && publicBase) return `${publicBase}/${key}`;
  const appUrl = (process.env.APP_URL || "").replace(/\/$/, "");
  const path = `/api/media/${key}`;
  return appUrl ? `${appUrl}${path}` : path;
}

export async function putObject(
  key: string,
  body: Buffer | string,
  contentType: string,
): Promise<string> {
  assertSafeKey(key);
  if (useS3) {
    await s3().send(
      new PutObjectCommand({ Bucket: bucket, Key: key, Body: body, ContentType: contentType }),
    );
    return key;
  }
  const target = safeLocalPath(key);
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.writeFile(target, body);
  return key;
}

export async function getObject(key: string): Promise<Buffer> {
  assertSafeKey(key);
  if (useS3) {
    const res = await s3().send(new GetObjectCommand({ Bucket: bucket, Key: key }));
    const bytes = await res.Body!.transformToByteArray();
    return Buffer.from(bytes);
  }
  return fs.readFile(safeLocalPath(key));
}

/** Deletes one object (audit M6: media must be removed on workspace deletion). */
export async function deleteObject(key: string): Promise<void> {
  assertSafeKey(key);
  if (useS3) {
    await s3().send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
    return;
  }
  await fs.rm(safeLocalPath(key), { force: true });
}

export async function presign(key: string, expiresIn = 3600): Promise<string> {
  assertSafeKey(key);
  if (!useS3) return `/api/media/${key}`;
  return getSignedUrl(
    s3(),
    new GetObjectCommand({ Bucket: bucket, Key: key }),
    { expiresIn },
  );
}

export function localPathFor(key: string): string {
  return safeLocalPath(key);
}

export async function ensureLocalDir(): Promise<void> {
  if (!useS3) await fs.mkdir(localDir, { recursive: true });
}
