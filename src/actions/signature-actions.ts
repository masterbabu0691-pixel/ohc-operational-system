// src/actions/signature-actions.ts
"use server";
// Signatures (owner decisions 26/27-11-2026):
//  - Doctors ONLY draw or upload their signature ("My signature"). Stamps are Vyora's (settings).
//  - A new / changed signature is PENDING until a Super Admin approves it; the doctor signs with the
//    approved one (or cannot sign until one is approved). Every change is logged; old files are kept.
import { and, eq, isNotNull } from "drizzle-orm";
import { nanoid } from "nanoid";
import { db } from "@/db";
import { files, users } from "@/db/schema";
import { requireUser } from "@/lib/authz";
import { writeAudit } from "@/lib/audit";
import { SIGNING_DOCTOR_ROLES } from "@/lib/policy";
import { ValidationError, toActionError } from "@/lib/action-errors";
import { detectFileType, getStorage, sha256Hex, storageKeyFor } from "@/lib/storage";

const MAX_SIGNATURE_BYTES = 1024 * 1024; // 1 MB

/** The signed-in doctor's approved signature and any signature waiting for approval. */
export async function getMySignature(): Promise<{ fileId: string | null; pendingFileId: string | null }> {
  try {
    const user = await requireUser(SIGNING_DOCTOR_ROLES);
    const row = (
      await db.select({ id: users.signatureFileId, pending: users.pendingSignatureFileId }).from(users).where(eq(users.id, user.id)).limit(1)
    )[0];
    return { fileId: row?.id ?? null, pendingFileId: row?.pending ?? null };
  } catch {
    return { fileId: null, pendingFileId: null };
  }
}

/** Saves a new signature image; it waits for Super Admin approval before it can be used. */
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
    const prevPending = (await db.select({ id: users.pendingSignatureFileId }).from(users).where(eq(users.id, user.id)).limit(1))[0]?.id ?? null;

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
      status: "PENDING_APPROVAL",
      uploadedBy: user.id,
      uploadedByName: user.name,
    });
    if (prevPending) {
      await db
        .update(files)
        .set({ status: "REPLACED", replacedByFileId: id, replacedAt: new Date(), replacedBy: user.name, replaceReason: "Replaced before approval" })
        .where(eq(files.id, prevPending));
    }
    await db.update(users).set({ pendingSignatureFileId: id }).where(eq(users.id, user.id));
    await writeAudit(user, {
      action: "SIGNATURE_SUBMITTED",
      entityType: "USER",
      entityId: user.id,
      previousState: prevPending ? { pendingSignatureFileId: prevPending } : null,
      newState: { pendingSignatureFileId: id, sha256: sha256Hex(bytes) },
    });
    return { success: true, fileId: id, pending: true };
  } catch (err: unknown) {
    return { success: false, error: toActionError(err) };
  }
}

/** Signatures waiting for approval (Super Admin). */
export async function listPendingSignatures() {
  try {
    await requireUser(["SUPER_ADMIN"]);
    return await db
      .select({
        userId: users.id,
        name: users.name,
        role: users.role,
        qualification: users.qualification,
        registrationNumber: users.registrationNumber,
        pendingFileId: users.pendingSignatureFileId,
        currentFileId: users.signatureFileId,
      })
      .from(users)
      .where(and(isNotNull(users.pendingSignatureFileId)));
  } catch {
    return [];
  }
}

/** Approve (activate) or reject a doctor's pending signature (Super Admin). */
export async function reviewSignature(params: { userId: string; approve: boolean; reason?: string }) {
  try {
    const admin = await requireUser(["SUPER_ADMIN"]);
    const u = (
      await db.select({ id: users.id, name: users.name, pending: users.pendingSignatureFileId, current: users.signatureFileId }).from(users).where(eq(users.id, params.userId)).limit(1)
    )[0];
    if (!u?.pending) throw new ValidationError("No signature is waiting for approval for this user.");
    if (params.approve) {
      await db.update(files).set({ status: "ACTIVE" }).where(eq(files.id, u.pending));
      if (u.current) {
        await db
          .update(files)
          .set({ status: "REPLACED", replacedByFileId: u.pending, replacedAt: new Date(), replacedBy: admin.name, replaceReason: "New signature approved" })
          .where(eq(files.id, u.current));
      }
      await db.update(users).set({ signatureFileId: u.pending, pendingSignatureFileId: null }).where(eq(users.id, u.id));
    } else {
      const reason = String(params.reason || "").trim();
      if (!reason) throw new ValidationError("Give a reason for rejecting the signature.");
      await db
        .update(files)
        .set({ status: "REJECTED", replaceReason: reason, replacedAt: new Date(), replacedBy: admin.name })
        .where(eq(files.id, u.pending));
      await db.update(users).set({ pendingSignatureFileId: null }).where(eq(users.id, u.id));
    }
    await writeAudit(admin, {
      action: params.approve ? "SIGNATURE_APPROVED" : "SIGNATURE_REJECTED",
      entityType: "USER",
      entityId: u.id,
      previousState: { signatureFileId: u.current, pendingSignatureFileId: u.pending },
      newState: params.approve ? { signatureFileId: u.pending } : { rejected: u.pending, reason: params.reason },
    });
    return { success: true };
  } catch (err: unknown) {
    return { success: false, error: toActionError(err) };
  }
}
