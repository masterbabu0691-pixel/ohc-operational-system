// src/actions/settings-actions.ts
"use server";

import { revalidatePath } from "next/cache";
import { db } from "@/db";
import { systemSettings } from "@/db/schema";
import { requireUser } from "@/lib/authz";
import { writeAudit } from "@/lib/audit";
import { ADMIN_ROLES } from "@/lib/policy";
import { ValidationError, toActionError } from "@/lib/action-errors";
import { SITE_SETTINGS_KEY, STAMP_MODES, cleanQrUrl, loadSiteSettings, type SiteSettings } from "@/lib/site-settings";
import { nanoid } from "nanoid";
import { files } from "@/db/schema";
import { detectFileType, getStorage, sha256Hex, storageKeyFor } from "@/lib/storage";

/** Card & report settings (admins can view; only Super Admin can change). */
export async function getSiteSettings(): Promise<{ settings: SiteSettings; canEdit: boolean }> {
  const user = await requireUser(ADMIN_ROLES);
  return { settings: await loadSiteSettings(), canEdit: user.role === "SUPER_ADMIN" };
}

export async function saveSiteSettings(input: Partial<SiteSettings>) {
  try {
    const user = await requireUser(["SUPER_ADMIN"]);
    const current = await loadSiteSettings();
    const next: SiteSettings = { ...current };
    for (const k of Object.keys(current) as (keyof SiteSettings)[]) {
      if (k === "stampImageFileId") continue; // set only by uploadStampImage
      const v = input[k];
      if (typeof v !== "string") continue;
      const t = v.trim();
      if (!t) throw new ValidationError("Fields cannot be empty.");
      if (t.length > 300) throw new ValidationError("Text is too long.");
      next[k] = t;
    }
    if (!(STAMP_MODES as readonly string[]).includes(next.stampMode)) throw new ValidationError("Choose a stamp option.");
    if (next.stampMode === "image" && !next.stampImageFileId) throw new ValidationError("Upload the stamp image first.");
    try {
      next.qrUrl = cleanQrUrl(next.qrUrl);
    } catch {
      throw new ValidationError("Enter a valid website address for the QR code, e.g. www.vyorahealthcare.com");
    }
    await db
      .insert(systemSettings)
      .values({ key: SITE_SETTINGS_KEY, value: next, updatedAt: new Date() })
      .onConflictDoUpdate({ target: systemSettings.key, set: { value: next, updatedAt: new Date() } });
    await writeAudit(user, { action: "SITE_SETTINGS_UPDATED", entityType: "SYSTEM_SETTING", entityId: SITE_SETTINGS_KEY, previousState: current, newState: next });
    revalidatePath("/admin/settings");
    return { success: true, settings: next };
  } catch (err: unknown) {
    return { success: false, error: toActionError(err) };
  }
}

/** Uploads Vyora's round stamp image (Super Admin) and switches the stamp to "image". */
export async function uploadStampImage(params: { imageDataUrl: string }) {
  try {
    const user = await requireUser(["SUPER_ADMIN"]);
    const m = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/.exec(String(params.imageDataUrl || ""));
    if (!m) throw new ValidationError("Choose a PNG or JPG image of the stamp.");
    const bytes = Buffer.from(m[2], "base64");
    if (bytes.length > 1024 * 1024) throw new ValidationError("The stamp image is larger than 1 MB.");
    const type = detectFileType(bytes);
    if (!type || !type.mime.startsWith("image/")) throw new ValidationError("Only PNG, JPG or WEBP images are accepted.");
    const id = `fil_${nanoid(14)}`;
    const storageKey = storageKeyFor(id);
    await getStorage().put(storageKey, bytes);
    await db.insert(files).values({
      id,
      kind: "STAMP",
      storageKey,
      originalName: `stamp.${type.ext}`,
      mimeType: type.mime,
      sizeBytes: bytes.length,
      sha256: sha256Hex(bytes),
      entityType: "SYSTEM_SETTING",
      entityId: SITE_SETTINGS_KEY,
      uploadedBy: user.id,
      uploadedByName: user.name,
    });
    const current = await loadSiteSettings();
    const next: SiteSettings = { ...current, stampImageFileId: id, stampMode: "image" };
    await db
      .insert(systemSettings)
      .values({ key: SITE_SETTINGS_KEY, value: next, updatedAt: new Date() })
      .onConflictDoUpdate({ target: systemSettings.key, set: { value: next, updatedAt: new Date() } });
    await writeAudit(user, { action: "STAMP_IMAGE_UPLOADED", entityType: "SYSTEM_SETTING", entityId: SITE_SETTINGS_KEY, previousState: { stampImageFileId: current.stampImageFileId }, newState: { stampImageFileId: id } });
    return { success: true, settings: next };
  } catch (err: unknown) {
    return { success: false, error: toActionError(err) };
  }
}
