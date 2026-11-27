// src/lib/camp-completion.ts — open items of a camp, checked when the coordinator signs
// "camp completed – data verified" (27-11-2026).
import { and, desc, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { diagnosticRecords, doctorReviews, employees } from "@/db/schema";
import { campSpecialistAssignments, pendingSpecialistStations } from "@/lib/specialist-signoff";

export interface CampCheck {
  checkedIn: number;
  stillInside: number;
  exited: number;
  escaped: number;
  reportsPending: number;
  finalNotSigned: number;
  specialistPending: number;
}

export const openItems = (c: CampCheck) => c.stillInside + c.escaped + c.reportsPending + c.finalNotSigned + c.specialistPending;

export async function campCheck(campId: string): Promise<CampCheck> {
  const [visits, signedRows, recs] = await Promise.all([
    db
      .select({ id: employees.id, exit: employees.exitStatus })
      .from(employees)
      .where(and(eq(employees.campId, campId), eq(employees.checkInStatus, "CHECKED_IN"))),
    db
      .select({ n: sql<number>`count(*)::int` })
      .from(doctorReviews)
      .innerJoin(employees, eq(doctorReviews.employeeId, employees.id))
      .where(and(eq(doctorReviews.campId, campId), eq(doctorReviews.isSigned, true), eq(employees.checkInStatus, "CHECKED_IN"))),
    db
      .select({ employeeId: diagnosticRecords.employeeId, station: diagnosticRecords.station, status: diagnosticRecords.reportStatus })
      .from(diagnosticRecords)
      .where(eq(diagnosticRecords.campId, campId))
      .orderBy(desc(diagnosticRecords.createdAt)),
  ]);
  // Latest result per person and test still waiting for its report file.
  const seen = new Set<string>();
  let reportsPending = 0;
  for (const r of recs) {
    const k = `${r.employeeId}:${r.station}`;
    if (seen.has(k)) continue;
    seen.add(k);
    if (r.status === "REPORT_PENDING") reportsPending++;
  }
  let specialistPending = 0;
  if (Object.keys(await campSpecialistAssignments(campId)).length) {
    for (const v of visits) specialistPending += (await pendingSpecialistStations(v.id, campId)).length;
  }
  const signed = signedRows[0]?.n ?? 0;
  return {
    checkedIn: visits.length,
    stillInside: visits.filter((v) => !v.exit).length,
    exited: visits.filter((v) => v.exit === "EXITED").length,
    escaped: visits.filter((v) => v.exit === "ESCAPED").length,
    reportsPending,
    finalNotSigned: Math.max(0, visits.length - signed),
    specialistPending,
  };
}
