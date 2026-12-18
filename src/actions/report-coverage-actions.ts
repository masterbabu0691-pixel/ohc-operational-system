"use server";
// REPORT STATUS PER EMPLOYEE (owner 08-12-2026): for one camp, every employee × the tests the client recommended
// (their own test list from the client file) → received ✓ / missing ✗. Lab is shown per test (e.g. Zinc separately).
// Read-only. Used by Bulk Report Upload so staff see at once who still needs which report.
import { and, desc, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { agencies, diagnosticRecords, employees, labNotProcessed, stationChecklist } from "@/db/schema";
import { assertCampAccess, requireUser } from "@/lib/authz";
import { toActionError } from "@/lib/action-errors";
import { getCampServiceConfig } from "@/lib/camp-config";
import { loadLabLibrary, toLabTest, isBloodGroupTest } from "@/lib/lab-library";
import { loadCms } from "@/lib/cms-store";
import { stationName } from "@/lib/cms";
import { loadDesksConfig } from "@/lib/desk-store";
import { findDesk } from "@/lib/desks";
import { visitTests } from "@/lib/visit-tests";

const VIEW_ROLES = ["SUPER_ADMIN", "ADMIN", "CAMP_COORDINATOR", "LAB_TECHNICIAN", "DIAGNOSTIC_TECHNICIAN", "OFFICE_DOCTOR"] as const;
const REPORT_STATIONS = new Set(["CHEST_XRAY", "ECG", "SPIROMETRY_PFT", "AUDIOMETRY"]);

export type CoverageStatus = "done" | "missing" | "report_missing" | "not_done" | "na" | "not_processed";
export type CoverageItem = { label: string; station: string; status: CoverageStatus };

export async function getReportCoverage(campId: string) {
  try {
    const user = await requireUser([...VIEW_ROLES]);
    await assertCampAccess(user, campId);
    const [cfg, library, cms, desks] = await Promise.all([getCampServiceConfig(campId), loadLabLibrary(), loadCms(), loadDesksConfig()]);
    const known = new Set(library.map((p) => p.canonicalKey));
    const svc = new Map(cfg.services.map((s) => [s.id, s]));
    const isReportStation = (st: string) => REPORT_STATIONS.has(st) || Boolean(findDesk(desks, st)?.allowReport);
    const label = (st: string) => findDesk(desks, st)?.name ?? stationName(cms, st);

    const people = await db
      .select({ id: employees.id, code: employees.empCode, name: employees.fullName, agency: agencies.name, status: employees.checkInStatus, assigned: employees.assignedServiceIds, bloodGroup: employees.bloodGroup })
      .from(employees)
      .leftJoin(agencies, eq(agencies.id, employees.agencyId))
      .where(eq(employees.campId, campId))
      .orderBy(employees.empCode);
    const ids = people.map((p) => p.id);
    // owner 18-12-2026: lab tests marked "Not processed" (sample could not be run)
    const npRows = ids.length ? await db.select({ e: labNotProcessed.employeeId, k: labNotProcessed.testKey }).from(labNotProcessed).where(eq(labNotProcessed.campId, campId)) : [];
    const notProcessed = new Set(npRows.map((r) => `${r.e}|${r.k}`));
    const [rows, recs] = ids.length
      ? await Promise.all([
          db.select({ e: stationChecklist.employeeId, st: stationChecklist.station, a: stationChecklist.arrivalStatus }).from(stationChecklist).where(and(eq(stationChecklist.campId, campId), inArray(stationChecklist.employeeId, ids))),
          db
            .select({ e: diagnosticRecords.employeeId, st: diagnosticRecords.station, rs: diagnosticRecords.reportStatus, data: diagnosticRecords.structuredData })
            .from(diagnosticRecords)
            .where(and(eq(diagnosticRecords.campId, campId), inArray(diagnosticRecords.employeeId, ids)))
            .orderBy(desc(diagnosticRecords.createdAt)),
        ])
      : [[], []];
    const desk = new Map(rows.map((r) => [`${r.e}|${r.st}`, String(r.a)]));
    const latest = new Map<string, (typeof recs)[number]>();
    for (const r of recs) if (!latest.has(`${r.e}|${r.st}`)) latest.set(`${r.e}|${r.st}`, r);

    const out = people.map((p) => {
      const checkedIn = p.status === "CHECKED_IN";
      const tests = visitTests(p.assigned, cfg.serviceIds, cfg.optionalServiceIds).map((id) => svc.get(id)).filter((s): s is NonNullable<typeof s> => Boolean(s));
      const items: CoverageItem[] = [];
      // lab – per test, so e.g. Zinc shows separately
      const labRec = latest.get(`${p.id}|PATHOLOGY_LAB`);
      const sd = (labRec?.data ?? {}) as Record<string, unknown>;
      const vals = ((sd.labValues as Record<string, unknown>) ?? sd) as Record<string, unknown>;
      for (const s of tests.filter((t) => t.station === "PATHOLOGY_LAB")) {
        if (isBloodGroupTest(s.code)) {
          items.push({ label: "Blood group", station: "PATHOLOGY_LAB", status: p.bloodGroup ? "done" : notProcessed.has(`${p.id}|BLOOD_GROUP`) ? "not_processed" : labRec ? "missing" : "not_done" });
          continue;
        }
        const keys = toLabTest(s, known).keys;
        const has = keys.some((k) => String(vals[k] ?? "").trim() !== "");
        items.push({ label: s.name, station: "PATHOLOGY_LAB", status: has ? "done" : notProcessed.has(`${p.id}|${s.id}`) ? "not_processed" : labRec ? "missing" : "not_done" });
      }
      // X-ray / PFT / Audio / ECG / desks that take reports
      const stations = Array.from(new Set(tests.map((t) => String(t.station)).filter(isReportStation)));
      for (const st of stations) {
        const a = desk.get(`${p.id}|${st}`);
        const r = latest.get(`${p.id}|${st}`);
        const status: CoverageStatus = r?.rs === "COMPLETE" ? "done" : r?.rs === "REPORT_PENDING" ? "report_missing" : a === "NA" || a === "SKIPPED" ? "na" : "not_done";
        items.push({ label: label(st), station: st, status });
      }
      return { employeeId: p.id, code: p.code, name: p.name, agency: p.agency ?? "Direct Payroll", checkedIn, items };
    });
    return { success: true as const, rows: out };
  } catch (err) {
    return { success: false as const, error: toActionError(err, "Could not load the report status."), rows: [] };
  }
}
