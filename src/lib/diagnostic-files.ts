// src/lib/diagnostic-files.ts
// Shared rules for diagnostic report files (Phase 3A, owner decisions 25-11-2026):
//  - a test can be "done, report attached later" (REPORT_PENDING);
//  - the desk role (or coordinator) may attach / replace files until the Office Doctor signs;
//  - after signing, a Super Admin must reopen first;
//  - the Office Doctor cannot sign while any report is pending.
import { and, desc, eq, getTableColumns, inArray, isNull, sql } from "drizzle-orm";
import { db, type Tx } from "@/db";
import { diagnosticRecords, doctorReviews, files } from "@/db/schema";
import { ValidationError } from "@/lib/action-errors";
import { isSignedReportReopenedSince } from "@/lib/signed-records";
import { reportFollowsStations } from "@/lib/report-follows";

/** True when the employee's final review is signed and has not been reopened by a Super Admin. */
export async function isFinalReviewLocked(employeeId: string): Promise<boolean> {
  const review = (
    await db
      .select({ isSigned: doctorReviews.isSigned, signedAt: doctorReviews.signedAt })
      .from(doctorReviews)
      .where(eq(doctorReviews.employeeId, employeeId))
      .limit(1)
  )[0];
  if (!review?.isSigned) return false;
  return !(await isSignedReportReopenedSince(employeeId, review.signedAt));
}

/** Diagnostic stations whose LATEST result for this visit is still waiting for its report file. */
export async function pendingReportStations(employeeId: string, campId: string): Promise<string[]> {
  const rows = await db
    .select({ station: diagnosticRecords.station, reportStatus: diagnosticRecords.reportStatus })
    .from(diagnosticRecords)
    .where(and(eq(diagnosticRecords.employeeId, employeeId), eq(diagnosticRecords.campId, campId)))
    .orderBy(desc(diagnosticRecords.createdAt));
  const latest = new Map<string, string>();
  for (const r of rows) if (!latest.has(r.station)) latest.set(r.station, r.reportStatus);
  // owner 18-12-2026: a report the Super Admin allowed to follow after sign-off ("Reports as attached") is not pending
  const follows = await reportFollowsStations(campId);
  return Array.from(latest.entries())
    .filter(([st, s]) => s === "REPORT_PENDING" && !follows.has(st))
    .map(([st]) => st);
}

/**
 * Validates that the given uploaded files belong to this visit / desk and are not yet linked,
 * then links them to the diagnostic record (inside the caller's transaction).
 */
export async function linkFilesToRecord(
  tx: Tx,
  fileIds: string[],
  target: { recordId: string; employeeId: string; campId: string; station: string }
) {
  const ids = Array.from(new Set(fileIds));
  if (ids.length === 0) return;
  const rows = await tx
    .select({ id: files.id })
    .from(files)
    .where(
      and(
        inArray(files.id, ids),
        eq(files.kind, target.station === "PATHOLOGY_LAB" ? "LAB_REPORT" : "DIAGNOSTIC_REPORT"),
        eq(files.employeeId, target.employeeId),
        eq(files.campId, target.campId),
        eq(files.station, target.station),
        eq(files.status, "ACTIVE"),
        isNull(files.entityId)
      )
    );
  if (rows.length !== ids.length) {
    throw new ValidationError("One or more files do not belong to this employee and desk, or are already attached.");
  }
  await tx
    .update(files)
    .set({ entityType: "DIAGNOSTIC_RECORD", entityId: target.recordId })
    .where(inArray(files.id, ids));
}

/** File metadata (never the content) for a set of diagnostic records. */
export async function filesForRecords(recordIds: string[]) {
  if (recordIds.length === 0) return [];
  return db
    .select({
      id: files.id,
      entityId: files.entityId,
      originalName: files.originalName,
      mimeType: files.mimeType,
      sizeBytes: files.sizeBytes,
      status: files.status,
      replaceReason: files.replaceReason,
      replacedAt: files.replacedAt,
      replacedBy: files.replacedBy,
      uploadedByName: files.uploadedByName,
      uploadedAt: files.uploadedAt,
    })
    .from(files)
    .where(and(eq(files.entityType, "DIAGNOSTIC_RECORD"), inArray(files.entityId, recordIds)))
    .orderBy(files.uploadedAt);
}

/**
 * Diagnostic record columns for screens: everything EXCEPT the old embedded images
 * (attachment_urls), plus how many there are. Old images open via
 * /api/legacy-attachments/:recordId/:index only when clicked.
 */
const { attachmentUrls: _embedded, ...diagnosticColumnsNoContent } = getTableColumns(diagnosticRecords);
void _embedded;
export const diagnosticListColumns = {
  ...diagnosticColumnsNoContent,
  legacyAttachmentCount: sql<number>`coalesce(jsonb_array_length(${diagnosticRecords.attachmentUrls}), 0)::int`,
};
