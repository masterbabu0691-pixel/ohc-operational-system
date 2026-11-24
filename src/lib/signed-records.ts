// src/lib/signed-records.ts
// A signed doctor report may only be amended after a Super Admin has reopened it.
// The reopen event is recorded in the audit log ("SIGNED_REPORT_REOPENED") and that
// entry is the source of truth. If it was never written, amendment stays blocked (fails closed).
import { and, eq, gt } from "drizzle-orm";
import { db } from "@/db";
import { auditLogs } from "@/db/schema";
import { writeAudit } from "@/lib/audit";

export const SIGNED_REPORT_REOPENED = "SIGNED_REPORT_REOPENED";

/** True if a Super Admin reopened this employee's signed report after it was last signed. */
export async function isSignedReportReopenedSince(employeeId: string, signedAt: Date | null): Promise<boolean> {
  const rows = await db
    .select({ id: auditLogs.id })
    .from(auditLogs)
    .where(
      and(
        eq(auditLogs.action, SIGNED_REPORT_REOPENED),
        eq(auditLogs.entityType, "EMPLOYEE"),
        eq(auditLogs.entityId, employeeId),
        ...(signedAt ? [gt(auditLogs.timestamp, signedAt)] : [])
      )
    )
    .limit(1);
  return rows.length > 0;
}

export async function recordSignedReportReopened(
  actor: { id: string; role: string },
  params: { employeeId: string; campId: string; station: string; reason: string; via: string }
) {
  await writeAudit(actor, {
    action: SIGNED_REPORT_REOPENED,
    entityType: "EMPLOYEE",
    entityId: params.employeeId,
    newState: { campId: params.campId, station: params.station, reason: params.reason, via: params.via },
  });
}

export const SIGNED_REPORT_LOCKED_MESSAGE =
  "This report is already signed. A Super Admin must reopen it (with a reason) before it can be amended.";
