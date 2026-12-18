// src/actions/report-follows-actions.ts
// "Reports as attached" (owner 18-12-2026): Super Admin switch per camp + the doctor's list of reports attached
// after the sign-off (flagged ones first) with "Reviewed".
"use server";

import { and, desc, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { diagnosticRecords, employees, systemSettings } from "@/db/schema";
import { requireUser, assertCampAccess } from "@/lib/authz";
import { writeAudit } from "@/lib/audit";
import { ValidationError, toActionError } from "@/lib/action-errors";
import { REPORT_FOLLOWS_KEY, REPORT_FOLLOWS_STATIONS, clearReportFollowsMemo, loadReportFollows } from "@/lib/report-follows";
import { stationLabeller } from "@/lib/report-scope";

const VIEW = ["SUPER_ADMIN", "ADMIN", "OFFICE_DOCTOR", "DOCTOR_EXAMINER", "CAMP_COORDINATOR"] as const;

export async function getReportFollowsPanel(campId: string) {
  try {
    const user = await requireUser([...VIEW]);
    await assertCampAccess(user, campId);
    const [cfg, labelOf] = await Promise.all([loadReportFollows(true), stationLabeller()]);
    const rows = await db
      .select({ id: diagnosticRecords.id, station: diagnosticRecords.station, findings: diagnosticRecords.findingsSummary, data: diagnosticRecords.structuredData, uhid: employees.uhid, name: employees.fullName })
      .from(diagnosticRecords)
      .innerJoin(employees, eq(employees.id, diagnosticRecords.employeeId))
      .where(and(eq(diagnosticRecords.campId, campId), sql`${diagnosticRecords.structuredData}->>'attachedAfterSignoff' = 'true'`))
      .orderBy(desc(diagnosticRecords.updatedAt))
      .limit(1000);
    const attached = rows.map((r) => {
      const d = (r.data ?? {}) as Record<string, unknown>;
      return { recordId: r.id, uhid: r.uhid ?? "", name: r.name ?? "", test: labelOf(r.station), findings: r.findings ?? "", flagged: Boolean(d.needsDoctorReview), reviewed: Boolean(d.afterSignoffReviewedAt), at: String(d.attachedAfterSignoffAt ?? "") };
    });
    return {
      success: true as const,
      canEdit: user.role === "SUPER_ADMIN",
      stations: REPORT_FOLLOWS_STATIONS.map((st) => ({ station: st, label: labelOf(st), on: (cfg.camps[campId] ?? []).includes(st) })),
      attached,
      toReview: attached.filter((a) => a.flagged && !a.reviewed).length,
    };
  } catch (err) {
    return { success: false as const, error: toActionError(err), canEdit: false, stations: [], attached: [], toReview: 0 };
  }
}

export async function setReportFollows(campId: string, stations: string[]) {
  try {
    const user = await requireUser(["SUPER_ADMIN"]);
    await assertCampAccess(user, campId);
    const ok = Array.from(new Set((stations ?? []).map(String).filter((s) => (REPORT_FOLLOWS_STATIONS as readonly string[]).includes(s))));
    const before = await loadReportFollows(true);
    const next = { camps: { ...before.camps } };
    if (ok.length) next.camps[campId] = ok;
    else delete next.camps[campId];
    await db.insert(systemSettings).values({ key: REPORT_FOLLOWS_KEY, value: next, updatedAt: new Date() }).onConflictDoUpdate({ target: systemSettings.key, set: { value: next, updatedAt: new Date() } });
    clearReportFollowsMemo();
    await writeAudit(user, { action: "REPORT_FOLLOWS_UPDATED", entityType: "CAMP", entityId: campId, previousState: { stations: before.camps[campId] ?? [] }, newState: { stations: ok } });
    return { success: true as const, stations: ok };
  } catch (err) {
    return { success: false as const, error: toActionError(err) };
  }
}

export async function markAfterSignoffReviewed(recordId: string) {
  try {
    const user = await requireUser(["SUPER_ADMIN", "ADMIN", "OFFICE_DOCTOR", "DOCTOR_EXAMINER"]);
    const rec = (await db.select({ id: diagnosticRecords.id, campId: diagnosticRecords.campId, data: diagnosticRecords.structuredData }).from(diagnosticRecords).where(eq(diagnosticRecords.id, recordId)).limit(1))[0];
    if (!rec) throw new ValidationError("Report not found.");
    await assertCampAccess(user, rec.campId);
    const data = { ...((rec.data ?? {}) as Record<string, unknown>), afterSignoffReviewedAt: new Date().toISOString(), afterSignoffReviewedBy: user.name };
    await db.update(diagnosticRecords).set({ structuredData: data }).where(eq(diagnosticRecords.id, recordId));
    await writeAudit(user, { action: "REPORT_AFTER_SIGNOFF_REVIEWED", entityType: "DIAGNOSTIC_RECORD", entityId: recordId, newState: { reviewedBy: user.name } });
    return { success: true as const };
  } catch (err) {
    return { success: false as const, error: toActionError(err) };
  }
}
