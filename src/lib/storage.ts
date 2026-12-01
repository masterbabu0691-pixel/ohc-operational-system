// src/lib/storage.ts
// Pluggable file storage (owner decision 25-11-2026: local disk now — this PC or the offline
// camp laptop — and a cloud bucket later by configuration only).
//
//   STORAGE_DRIVER=local (default)   LOCAL_STORAGE_DIR=<folder> (default: ./storage-data)
//   STORAGE_DRIVER=r2 (or s3)        cloud bucket – see BucketStorage below (used on Vercel)
//
// NOTE: Vercel's disk is temporary, so the online system must use STORAGE_DRIVER=r2.
import { createHash } from "crypto";
import { promises as fs } from "fs";
import path from "path";

export interface StorageDriver {
  put(key: string, bytes: Buffer): Promise<void>;
  get(key: string): Promise<Buffer>;
  /** Removes a temporary object (only used for file pieces arriving from a camp server). */
  remove(key: string): Promise<void>;
}

const SAFE_KEY = /^[a-z0-9/_-]+$/i;

class LocalDiskStorage implements StorageDriver {
  constructor(private root: string) {}
  private resolve(key: string) {
    if (!SAFE_KEY.test(key) || key.includes("..")) throw new Error("Invalid storage key.");
    const full = path.resolve(this.root, key);
    if (!full.startsWith(path.resolve(this.root) + path.sep)) throw new Error("Invalid storage key.");
    return full;
  }
  async put(key: string, bytes: Buffer) {
    const full = this.resolve(key);
    await fs.mkdir(path.dirname(full), { recursive: true });
    // "wx": never overwrite an existing stored file.
    await fs.writeFile(full, bytes, { flag: "wx" });
  }
  async get(key: string) {
    return fs.readFile(this.resolve(key));
  }
  async remove(key: string) {
    await fs.rm(this.resolve(key), { force: true });
  }
}

let driver: StorageDriver | null = null;

export function getStorage(): StorageDriver {
  if (driver) return driver;
  const kind = (process.env.STORAGE_DRIVER || "local").toLowerCase();
  if (kind === "local") {
    driver = new LocalDiskStorage(process.env.LOCAL_STORAGE_DIR || path.join(process.cwd(), "storage-data"));
    return driver;
  }
  if (kind === "r2" || kind === "s3") {
    const need = ["S3_ENDPOINT", "S3_BUCKET", "S3_ACCESS_KEY_ID", "S3_SECRET_ACCESS_KEY"] as const;
    const missing = need.filter((k) => !process.env[k]);
    if (missing.length) throw new Error(`File storage is not set up: missing ${missing.join(", ")}.`);
    driver = new BucketStorage({
      endpoint: process.env.S3_ENDPOINT!,
      bucket: process.env.S3_BUCKET!,
      accessKeyId: process.env.S3_ACCESS_KEY_ID!,
      secretAccessKey: process.env.S3_SECRET_ACCESS_KEY!,
      region: process.env.S3_REGION || "auto",
    });
    return driver;
  }
  throw new Error(`Unknown file storage driver "${kind}".`);
}

/**
 * Cloud bucket (owner decision 01-12-2026: Cloudflare R2; any S3-compatible bucket works).
 *   STORAGE_DRIVER=r2  S3_ENDPOINT=https://<account-id>.r2.cloudflarestorage.com  S3_BUCKET=vyora-files
 *   S3_ACCESS_KEY_ID=…  S3_SECRET_ACCESS_KEY=…  (S3_REGION=auto)
 * Same rules as the local disk: safe keys only, a stored file is never overwritten.
 */
class BucketStorage implements StorageDriver {
  private client: Promise<import("@aws-sdk/client-s3").S3Client>;
  constructor(private cfg: { endpoint: string; bucket: string; accessKeyId: string; secretAccessKey: string; region: string }) {
    this.client = import("@aws-sdk/client-s3").then(
      ({ S3Client }) =>
        new S3Client({
          endpoint: cfg.endpoint,
          region: cfg.region,
          forcePathStyle: true,
          credentials: { accessKeyId: cfg.accessKeyId, secretAccessKey: cfg.secretAccessKey },
        })
    );
  }
  private check(key: string) {
    if (!SAFE_KEY.test(key) || key.includes("..")) throw new Error("Invalid storage key.");
    return key;
  }
  async put(key: string, bytes: Buffer) {
    const { PutObjectCommand } = await import("@aws-sdk/client-s3");
    try {
      // IfNoneMatch "*": the bucket refuses to replace an existing object (like "wx" on disk).
      await (await this.client).send(new PutObjectCommand({ Bucket: this.cfg.bucket, Key: this.check(key), Body: bytes, IfNoneMatch: "*" }));
    } catch (e) {
      const status = (e as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;
      if (status === 412) throw Object.assign(new Error("EEXIST: a stored file with this key already exists."), { code: "EEXIST" });
      throw e;
    }
  }
  async get(key: string) {
    const { GetObjectCommand } = await import("@aws-sdk/client-s3");
    try {
      const res = await (await this.client).send(new GetObjectCommand({ Bucket: this.cfg.bucket, Key: this.check(key) }));
      return Buffer.from(await res.Body!.transformToByteArray());
    } catch (e) {
      if ((e as { name?: string }).name === "NoSuchKey") throw Object.assign(new Error("ENOENT: stored file not found."), { code: "ENOENT" });
      throw e;
    }
  }
  async remove(key: string) {
    const { DeleteObjectCommand } = await import("@aws-sdk/client-s3");
    await (await this.client).send(new DeleteObjectCommand({ Bucket: this.cfg.bucket, Key: this.check(key) }));
  }
}

// ---------------------------------------------------------------------------
// Upload validation: real file type from the first bytes (not the file name), size limit.
// ---------------------------------------------------------------------------

export const MAX_UPLOAD_BYTES = 20 * 1024 * 1024; // 20 MB

const SIGNATURES: { mime: string; ext: string; test: (b: Buffer) => boolean }[] = [
  { mime: "application/pdf", ext: "pdf", test: (b) => b.subarray(0, 5).toString("latin1") === "%PDF-" },
  { mime: "image/jpeg", ext: "jpg", test: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { mime: "image/png", ext: "png", test: (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  { mime: "image/webp", ext: "webp", test: (b) => b.subarray(0, 4).toString("latin1") === "RIFF" && b.subarray(8, 12).toString("latin1") === "WEBP" },
];

/** Detects PDF / JPEG / PNG / WEBP from file content. Returns null for anything else. */
export function detectFileType(bytes: Buffer): { mime: string; ext: string } | null {
  for (const s of SIGNATURES) if (bytes.length >= 12 && s.test(bytes)) return { mime: s.mime, ext: s.ext };
  return null;
}

export function sha256Hex(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/** Storage key: year/month/file-id (no user-controlled text). */
export function storageKeyFor(fileId: string, now = new Date()): string {
  const y = now.getUTCFullYear();
  const m = String(now.getUTCMonth() + 1).padStart(2, "0");
  return `${y}/${m}/${fileId}`;
}

/** File name safe for a Content-Disposition header. */
export function safeDownloadName(name: string): string {
  return name.replace(/[^\w.\- ]+/g, "_").slice(0, 120) || "file";
}
