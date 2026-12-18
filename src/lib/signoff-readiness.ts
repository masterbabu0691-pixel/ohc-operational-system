// src/lib/signoff-readiness.ts
// Who can be signed now, for a whole camp in a few queries (owner 17-12-2026: "Reports pending" list in the final
// sign-off so the doctor is never confused). Waiting = report file not attached · specialist not signed · lab
// results incomplete · a test not done at the camp. Same rules as the one-click check (signoff-check.ts).
import "server-only";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/db";
import { camps, clients, diagnosticRecords, doctorReviews, employees, services, specialistSignoffs, stationChecklist, systemSettings } from "@/db/schema";
import { buildSummaries, type SummaryData } from "@/lib/summary-report";
import { campSpecialistAssignments } from "@/lib/specialist-signoff";
import { loadSpecialistConfig } from "@/lib/specialist-config";
import { getCampServiceConfig } from "@/lib/camp-config";
import { visitTests } from "@/lib/visit-tests";
import { SIGNOFF_CONFIG_KEY, checkForOneClick, normalizeSignoffConfig, type SignoffCheck, type SignoffConfig } from "@/lib/signoff-check";
import { TEMPLATE_DESKS, TEMPLATE_SETTING_KEY, mergeTemplates } from "@/lib/templates";
import { stationLabeller } from "@/lib/report-scope";
import { reportFollowsStations } from "@/lib/report-follows";

export async function loadSignoffConfig(): Promise<SignoffConfig> {
  const row = (await db.select({ value: systemSettings.value }).from(systemSettings).where(eq(systemSettings.key, SIGNOFF_CONFIG_KEY)).limit(1))[0];
  return normalizeSignoffConfig(row?.value);
}

/** Field-exam normal texts: the saved templates AND the defaults (older records kept the default wording). */
async function normalExamTexts(): Promise<string[]> {
  const row = (await db.select({ value: systemSettings.value }).from(systemSettings).where(eq(systemSettings.key, TEMPLATE_SETTING_KEY)).limit(1))[0];
  const saved = mergeTemplates(row?.value).FIELD_DOCTOR_EXAM ?? {};
  const defaults = TEMPLATE_DESKS.find((d) => d.desk === "FIELD_DOCTOR_EXAM")?.fields.map((f) => f.text) ?? [];
  return [...Object.values(saved), ...defaults].filter(Boolean);
}

async function arrivalsFor(campId: string, ids: string[]): Promise<Map<string, Record<string, string>>> {
  const out = new Map<string, Record<string, string>>();
  if (!ids.length) return out;
  const rows = await db
    .select({ e: stationChecklist.employeeId, st: stationChecklist.station, a: stationChecklist.arrivalStatus, s: stationChecklist.status })
    .from(stationChecklist)
    .where(and(eq(stationChecklist.campId, campId), inArray(stationChecklist.employeeId, ids)));
  for (const r of rows) {
    const m = out.get(r.e) ?? {};
    m[r.st] = r.s === "COMPLETED" ? "COMPLETED" : String(r.a);
    out.set(r.e, m);
  }
  return out;
}

/** Per employee: stations whose LATEST result is still waiting for its report file (batch of pendingReportStations). */
export async function pendingReportsByEmployee(campId: string, ids: string[]): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  if (!ids.length) return out;
  const rows = await db
    .select({ e: diagnosticRecords.employeeId, st: diagnosticRecords.station, rs: diagnosticRecords.reportStatus })
    .from(diagnosticRecords)
    .where(and(eq(diagnosticRecords.campId, campId), inArray(diagnosticRecords.employeeId, ids)))
    .orderBy(desc(diagnosticRecords.createdAt));
  const seen = new Set<string>();
  const follows = await reportFollowsStations(campId);
  for (const r of rows) {
    const k = `${r.e}|${r.st}`;
    if (seen.has(k)) continue;
    seen.add(k);
    if (r.rs === "REPORT_PENDING" && !follows.has(r.st as string)) out.set(r.e, [...(out.get(r.e) ?? []), r.st as string]);
  }
  return out;
}

/** Per employee: tests still waiting for the specialist (batch of pendingSpecialistStations – same rules). */
export async function pendingSpecialistByEmployee(campId: string, ids: string[]): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  if (!ids.length) return out;
  const [assign, config, emps, campConfig, live, done, records] = await Promise.all([
    campSpecialistAssignments(campId),
    loadSpecialistConfig(),
    db.select({
      id: employees.id, assigned: employees.assignedServiceIds,
      v1: employees.nurseVisionDistanceRight, v2: employees.nurseVisionDistanceLeft, v3: employees.nurseVisionNearRight, v4: employees.nurseVisionNearLeft, v5: employees.nurseColorVision,
    }).from(employees).where(inArray(employees.id, ids)),
    getCampServiceConfig(campId),
    db.select({ id: services.id, station: services.station }).from(services),
    db.select({ e: specialistSignoffs.employeeId, st: specialistSignoffs.station }).from(specialistSignoffs).where(and(eq(specialistSignoffs.campId, campId), inArray(specialistSignoffs.employeeId, ids))),
    db.select({ e: diagnosticRecords.employeeId, st: diagnosticRecords.station }).from(diagnosticRecords).where(and(eq(diagnosticRecords.campId, campId), inArray(diagnosticRecords.employeeId, ids))),
  ]);
  const rules = config.rules.filter((r) => assign[r.station]);
  if (!rules.length) return out;
  const stationOf = new Map<string, string>(live.map((s) => [s.id, s.station as string]));
  for (const s of campConfig.services) stationOf.set(s.id, s.station);
  const signed = new Set(done.map((d) => `${d.e}|${d.st}`));
  const did = new Set(records.map((r) => `${r.e}|${r.st}`));
  for (const e of emps) {
    const inPackage = new Set(visitTests(e.assigned, campConfig.serviceIds, campConfig.optionalServiceIds).map((id) => stationOf.get(id)).filter(Boolean) as string[]);
    const nurseVision = [e.v1, e.v2, e.v3, e.v4, e.v5].some((x) => String(x ?? "").trim() !== "");
    const waiting: string[] = [];
    for (const rule of rules) {
      if (!inPackage.has(rule.station) && !did.has(`${e.id}|${rule.station}`)) continue;
      if (rule.station === "VISION_SCREENING" && !nurseVision) continue;
      if (!signed.has(`${e.id}|${rule.station}`)) waiting.push(rule.station);
    }
    if (waiting.length) out.set(e.id, waiting);
  }
  return out;
}

/** The one-click check for many employees at once (summaries + specialists + report files). */
export async function checkEmployees(campId: string, summaries: SummaryData[], config?: SignoffConfig): Promise<Map<string, SignoffCheck>> {
  const ids = summaries.map((s) => s.employeeId);
  const [cfg, arrivals, normalTexts, labelOf, spec, reports, client] = await Promise.all([
    config ?? loadSignoffConfig(),
    arrivalsFor(campId, ids),
    normalExamTexts(),
    stationLabeller(),
    pendingSpecialistByEmployee(campId, ids),
    pendingReportsByEmployee(campId, ids),
    db.select({ allowNotDone: clients.signWithTestsNotDone }).from(camps).innerJoin(clients, eq(clients.id, camps.clientId)).where(eq(camps.id, campId)).limit(1),
  ]);
  const allowNotDone = Boolean(client[0]?.allowNotDone);
  const out = new Map<string, SignoffCheck>();
  for (const s of summaries) {
    const c = checkForOneClick(s, { arrivals: arrivals.get(s.employeeId) ?? {}, minorFlags: cfg.minorFlags, normalTexts, allowNotDone });
    c.blanks = c.blanks.map((st) => labelOf(st));
    if (c.state !== "signed") {
      c.waiting = c.waiting.map((w) => (/^[A-Z_]+$/.test(w) ? `${labelOf(w)}: test not done` : w));
      const files = (reports.get(s.employeeId) ?? []).map((st) => `${labelOf(st)}: report not attached`);
      const specs = (spec.get(s.employeeId) ?? []).map((st) => `${labelOf(st)}: specialist not signed`);
      // a "report pending" line from the summary and the file check say the same thing – keep one
      c.waiting = [...c.waiting.filter((w) => !/: report pending$/.test(w)), ...files, ...specs];
      if (c.waiting.length) c.state = "not_ready";
    }
    out.set(s.employeeId, c);
  }
  return out;
}

/** Unsigned employees of a camp: who cannot be signed yet (what is missing), and who is signed with blanks. */
export async function campSignoffWaiting(campId: string): Promise<{ waiting: Record<string, string[]>; blanks: Record<string, string[]> }> {
  // only the UNSIGNED people (signed ones never wait) – much less work on big camps
  const rows = await db
    .select({ id: employees.id })
    .from(employees)
    .leftJoin(doctorReviews, eq(doctorReviews.employeeId, employees.id))
    .where(and(eq(employees.campId, campId), eq(employees.checkInStatus, "CHECKED_IN"), sql`coalesce(${doctorReviews.isSigned}, false) = false`));
  if (!rows.length) return { waiting: {}, blanks: {} };
  const unsigned = (await buildSummaries(campId, { employeeIds: rows.map((r) => r.id) })).filter((s) => !s.signed);
  const checks = await checkEmployees(campId, unsigned);
  const waiting: Record<string, string[]> = {};
  const blanks: Record<string, string[]> = {};
  for (const [id, c] of checks) {
    if (c.state === "not_ready") waiting[id] = c.waiting;
    if (c.blanks.length) blanks[id] = c.blanks;
  }
  return { waiting, blanks };
}
