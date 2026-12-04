// src/actions/laptop-package-actions.ts – "Camp laptop package" (owner 04-12-2026): Super Admin downloads the
// latest OFFLINE camp package (made with npm run camp:package:offline, put in the cloud bucket with
// scripts/ops/upload-camp-package.mjs). The file is too big for a Vercel function, so the browser gets a private
// 10-minute link straight to the bucket. Every download is logged.
"use server";

import { requireUser } from "@/lib/authz";
import { writeAudit } from "@/lib/audit";
import { ValidationError, toActionError } from "@/lib/action-errors";
import { getStorage } from "@/lib/storage";
import { presignGetUrl } from "@/lib/s3-presign";

export interface LaptopPackageInfo { version: string; key: string; fileName: string; sizeBytes: number; sha256: string; uploadedAt: string }
const INFO_KEY = "camp-package/latest";

async function readInfo(): Promise<LaptopPackageInfo | null> {
  try {
    const raw = JSON.parse((await getStorage().get(INFO_KEY)).toString("utf8")) as LaptopPackageInfo;
    return raw?.key?.startsWith("camp-package/") ? raw : null;
  } catch {
    return null;
  }
}

export async function getLaptopPackageInfo() {
  try {
    await requireUser(["SUPER_ADMIN"]);
    const cloud = ["r2", "s3"].includes((process.env.STORAGE_DRIVER || "local").toLowerCase());
    return { success: true as const, cloud, info: cloud ? await readInfo() : null };
  } catch (err) {
    return { success: false as const, error: toActionError(err, "Could not load the camp laptop package.") };
  }
}

export async function getLaptopPackageLink() {
  try {
    const me = await requireUser(["SUPER_ADMIN"]);
    if (!["r2", "s3"].includes((process.env.STORAGE_DRIVER || "local").toLowerCase())) throw new ValidationError("The package is only available on the online system.");
    const info = await readInfo();
    if (!info) throw new ValidationError("No camp laptop package has been uploaded yet.");
    const url = presignGetUrl({
      endpoint: process.env.S3_ENDPOINT!, bucket: process.env.S3_BUCKET!, key: info.key,
      accessKeyId: process.env.S3_ACCESS_KEY_ID!, secretAccessKey: process.env.S3_SECRET_ACCESS_KEY!,
      region: process.env.S3_REGION || "auto", expiresSeconds: 600, downloadName: info.fileName,
    });
    await writeAudit(me, { action: "CAMP_PACKAGE_DOWNLOADED", entityType: "SYSTEM", entityId: info.version });
    return { success: true as const, url };
  } catch (err) {
    return { success: false as const, error: toActionError(err, "Could not make the download link.") };
  }
}
