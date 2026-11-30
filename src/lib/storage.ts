// src/lib/storage.ts
// Pluggable file storage (owner decision 25-11-2026: local disk now — this PC or the offline
// camp laptop — and a cloud bucket later by configuration only).
//
//   STORAGE_DRIVER=local (default)   LOCAL_STORAGE_DIR=<folder> (default: ./storage-data)
//   STORAGE_DRIVER=s3                (not connected yet — see TODO below)
//
// NOTE: Vercel's disk is temporary. Before a Vercel deployment accepts uploads, a cloud
// driver must be configured, otherwise files would be lost on redeploy.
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
  // TODO(cloud): add an S3-compatible driver (AWS S3 Mumbai / Cloudflare R2 / MinIO on the camp hub).
  throw new Error(`File storage driver "${kind}" is not configured yet.`);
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
