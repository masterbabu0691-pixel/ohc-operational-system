// src/lib/lab-pending.ts
// Lab "done" vs "not attended" at sign-off (owner 18-12-2026, all camps):
//  - blood / urine COLLECTED (phlebotomy tick) = the lab test WAS done → it must have a result, or be marked
//    "Not processed" (insufficient / haemolysed …, per test, with a reason). Until then the person stays in
//    "Reports pending" – never a silent blank.
//  - sample NOT collected = not attended → blank (client switch "sign with tests not done").
//  - "Not processed" prints blank like "not attended"; the reason stays in the system and the audit log.
//  - owner 26-12-2026: the latest lab report is an INTERIM report (e.g. Zinc still running in the lab) → a test
//    without its value is "awaited": it does NOT block the sign-off, the summary prints "Report awaited", and the
//    final report is added later (replace with final → the doctor confirms in "Final lab added – review").
import "server-only";
import { and, desc, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { diagnosticRecords, employees, labNotProcessed, services } from "@/db/schema";
import { getCampServiceConfig } from "@/lib/camp-config";
import { loadLabLibrary, toLabTest, isBloodGroupTest } from "@/lib/lab-library";
import { isUrineKey, LEGACY_KEY_ALIASES } from "@/lib/lab-params";
import { visitTests } from "@/lib/visit-tests";

export const NOT_PROCESSED_REASONS = ["Insufficient sample", "Haemolysed sample", "Clotted sample", "Sample rejected by the lab", "Lab could not run the test", "Other"] as const;
export const BLOOD_GROUP_KEY = "BLOOD_GROUP";

export type LabTestStatus = "done" | "pending" | "awaited" | "not_processed" | "not_attended";
export type LabTestState = { key: string; name: string; kind: "blood" | "urine"; status: LabTestStatus; reason?: string; by?: string };

/** Per employee: every lab test of the visit with its status (one query batch for many people). */
export async function labTestStates(campId: string, ids: string[]): Promise<Map<string, LabTestState[]>> {
  const out = new Map<string, LabTestState[]>();
  if (!ids.length) return out;
  const [cfg, library, people, recs, marks] = await Promise.all([
    getCampServiceConfig(campId),
    loadLabLibrary(),
    db.select({ id: employees.id, assigned: employees.assignedServiceIds, blood: employees.bloodCollected, urine: employees.urineCollected, bloodGroup: employees.bloodGroup }).from(employees).where(inArray(employees.id, ids)),
    db.select({ e: diagnosticRecords.employeeId, data: diagnosticRecords.structuredData, interim: diagnosticRecords.isInterim }).from(diagnosticRecords).where(and(eq(diagnosticRecords.campId, campId), eq(diagnosticRecords.station, "PATHOLOGY_LAB"), inArray(diagnosticRecords.employeeId, ids))).orderBy(desc(diagnosticRecords.createdAt)),
    db.select().from(labNotProcessed).where(and(eq(labNotProcessed.campId, campId), inArray(labNotProcessed.employeeId, ids))),
  ]);
  const known = new Set(library.map((p) => p.canonicalKey));
  const svc = new Map(cfg.services.map((s) => [s.id, s]));
  const extra = Array.from(new Set(people.flatMap((p) => p.assigned ?? []))).filter((id) => !svc.has(id));
  if (extra.length) {
    for (const s of await db.select().from(services).where(inArray(services.id, extra))) svc.set(s.id, { id: s.id, code: s.code, name: s.name, station: s.station, subCategory: s.subCategory, schemaDefinition: s.schemaDefinition } as never);
  }
  const latest = new Map<string, Record<string, unknown>>();
  const interim = new Set<string>();
  for (const r of recs) {
    if (latest.has(r.e)) continue;
    latest.set(r.e, (r.data ?? {}) as Record<string, unknown>);
    if (r.interim) interim.add(r.e);
  }
  const markOf = new Map(marks.map((m) => [`${m.employeeId}|${m.testKey}`, m]));
  for (const p of people) {
    const sd = latest.get(p.id) ?? {};
    const raw = ((sd.labValues as Record<string, unknown>) ?? sd) as Record<string, unknown>;
    const vals: Record<string, string> = {};
    for (const [k, v] of Object.entries(raw)) if (String(v ?? "").trim()) vals[LEGACY_KEY_ALIASES[k] ?? k] = String(v);
    const tests = visitTests(p.assigned, cfg.serviceIds, cfg.optionalServiceIds).map((id) => svc.get(id)).filter((s): s is NonNullable<typeof s> => Boolean(s) && s!.station === "PATHOLOGY_LAB");
    const list: LabTestState[] = [];
    for (const s of tests) {
      const bg = isBloodGroupTest(s.code);
      const key = bg ? BLOOD_GROUP_KEY : s.id;
      const keys = bg ? [] : toLabTest(s, known).keys;
      const kind: "blood" | "urine" = !bg && keys.length > 0 && keys.every((k) => isUrineKey(k)) ? "urine" : "blood";
      const has = bg ? Boolean(String(p.bloodGroup ?? "").trim()) : keys.some((k) => String(vals[k] ?? "").trim() !== "");
      const mark = markOf.get(`${p.id}|${key}`);
      const collected = kind === "urine" ? p.urine : p.blood;
      const status: LabTestStatus = has ? "done" : mark ? "not_processed" : collected ? (interim.has(p.id) ? "awaited" : "pending") : "not_attended";
      list.push({ key, name: bg ? "Blood group" : s.name, kind, status, ...(mark ? { reason: mark.reason + (mark.note ? ` – ${mark.note}` : ""), by: mark.byName } : {}) });
    }
    out.set(p.id, list);
  }
  return out;
}

/** "Lab: CBC, Zinc – sample collected, result pending" (empty when nothing is pending). */
export function labPendingText(states: LabTestState[] | undefined): string {
  const pend = (states ?? []).filter((s) => s.status === "pending").map((s) => s.name);
  return pend.length ? `Lab: ${pend.join(", ")} – sample collected, result pending` : "";
}
