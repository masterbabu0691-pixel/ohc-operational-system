// src/actions/signature-actions.ts
"use server";
// Saved signature (owner decision 26-11-2026): the doctor draws or uploads it once ("My signature"
// on the Office Doctor page); it is reused at every sign-off. Every change is logged; the old file
// is kept (REPLACED). Super Admin approval of signatures follows in the signatures phase.
import { eq } from "drizzle-orm";
import { nanoid } from "nanoid";
import { db } from "@/db";
import { files, users } from "@/db/schema";
import { requireUser } from "@/lib/authz";
import { writeAudit } from "@/lib/audit";
import { SIGNING_DOCTOR_ROLES } from "@/lib/policy";
import { ValidationError, toActionError } from "@/lib/action-errors";
import { detectFileType, getStorage, sha256Hex, storageKeyFor } from "@/lib/storage";

const MAX_SIGNATURE_BYTES = 1024 * 1024; // 1 MB

/** The signed-in doctor's saved signature (file id), if any. */
export async function getMySignature(): Promise<{ fileId: string | null }> {
  try {
    const user = await requireUser(SIGNING_DOCTOR_ROLES);
    const row = (await db.select({ id: users.signatureFileId }).from(users).where(eq(users.id, user.id)).limit(1))[0];
    return { fileId: row?.id ?? null };
  } catch {
    return { fileId: null };
  }
}

/** Saves a new signature image (PNG/JPG/WEBP data URL from the drawing box or an uploaded photo). */
export async function saveMySignature(params: { imageDataUrl: string }) {
  try {
    const user = await requireUser(SIGNING_DOCTOR_ROLES);
    const m = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/.exec(String(params.imageDataUrl || ""));
    if (!m) throw new ValidationError("Draw your signature or choose a PNG / JPG image.");
    const bytes = Buffer.from(m[2], "base64");
    if (bytes.length < 200) throw new ValidationError("The signature looks empty. Please draw it again.");
    if (bytes.length > MAX_SIGNATURE_BYTES) throw new ValidationError("The signature image is larger than 1 MB.");
    const type = detectFileType(bytes);
    if (!type || !type.mime.startsWith("image/")) throw new ValidationError("Only PNG, JPG or WEBP images are accepted.");

    const id = `fil_${nanoid(14)}`;
    const storageKey = storageKeyFor(id);
    await getStorage().put(storageKey, bytes);
    const previous = (await db.select({ id: users.signatureFileId }).from(users).where(eq(users.id, user.id)).limit(1))[0]?.id ?? null;

    await db.insert(files).values({
      id,
      kind: "SIGNATURE",
      storageKey,
      originalName: `signature.${type.ext}`,
      mimeType: type.mime,
      sizeBytes: bytes.length,
      sha256: sha256Hex(bytes),
      entityType: "USER",
      entityId: user.id,
      uploadedBy: user.id,
      uploadedByName: user.name,
    });
    if (previous) {
      await db
        .update(files)
        .set({ status: "REPLACED", replacedByFileId: id, replacedAt: new Date(), replacedBy: user.name, replaceReason: "New signature saved by the doctor" })
        .where(eq(files.id, previous));
    }
    await db.update(users).set({ signatureFileId: id }).where(eq(users.id, user.id));
    await writeAudit(user, {
      action: previous ? "SIGNATURE_REPLACED" : "SIGNATURE_SAVED",
      entityType: "USER",
      entityId: user.id,
      previousState: previous ? { signatureFileId: previous } : null,
      newState: { signatureFileId: id, sha256: sha256Hex(bytes) },
    });
    return { success: true, fileId: id };
  } catch (err: unknown) {
    return { success: false, error: toActionError(err) };
  }
}
