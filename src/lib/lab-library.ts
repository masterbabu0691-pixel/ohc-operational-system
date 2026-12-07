// src/lib/lab-library.ts
// Server-side: the lab parameter library (database edits over the standard defaults) and the
// lab tests that apply to one patient (package tests + tests added as "Extra").
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { employees, labParameterAliases, services } from "@/db/schema";
import { getCampServiceConfig, type SnapshotService } from "@/lib/camp-config";
import { mergeLibrary, resolveFieldKey, withTypedParameterNames, type LabParameter } from "@/lib/lab-params";

import { visitTests } from "@/lib/visit-tests";
export async function loadLabLibrary(): Promise<LabParameter[]> {
  const [rows, labServices] = await Promise.all([
    db.select().from(labParameterAliases),
    db.select({ schemaDefinition: services.schemaDefinition }).from(services).where(eq(services.station, "PATHOLOGY_LAB")),
  ]);
  const merged = mergeLibrary(
    rows.map((r) => ({
      canonicalKey: r.canonicalKey,
      displayLabel: r.displayLabel,
      unit: r.unit,
      group: r.paramGroup,
      normalMin: r.normalMin,
      normalMax: r.normalMax,
      normalMinFemale: r.normalMinFemale,
      normalMaxFemale: r.normalMaxFemale,
      normalText: r.normalText,
      aliases: r.aliases ?? [],
      sortOrder: r.sortOrder,
      reviewedByName: r.reviewedByName,
      reviewedAt: r.reviewedAt,
    }))
  );
  return withTypedParameterNames(merged, labServices.map((s) => s.schemaDefinition));
}

/** 0030 (owner 05-12-2026): the Blood Group test – recorded in the lab's own Blood Group box (group + Rh). */
export const BLOOD_GROUP_CODES = ["SRV_BLOOD_GROUP", "SRV_BLOOD GROUP"];
export const isBloodGroupTest = (code: string | null | undefined) => BLOOD_GROUP_CODES.includes(String(code ?? ""));

export interface LabTest {
  id: string;
  code: string;
  name: string;
  subCategory: string;
  /** Parameter keys (resolved against the library). */
  keys: string[];
}

export function toLabTest(s: Pick<SnapshotService, "id" | "code" | "name" | "subCategory" | "schemaDefinition">, knownKeys: Set<string>): LabTest {
  const fields: string[] = Array.isArray((s.schemaDefinition as { fields?: unknown })?.fields)
    ? ((s.schemaDefinition as { fields: string[] }).fields)
    : [];
  return {
    id: s.id,
    code: s.code,
    name: s.name,
    subCategory: s.subCategory || "Blood Test",
    keys: Array.from(new Set(fields.map((f) => resolveFieldKey(f, knownKeys)).filter((k) => k && k !== "bloodGroup"))),
  };
}

/** Active lab tests in the catalogue (offered as "Add extra test"). */
export async function labTestCatalogue(knownKeys: Set<string>): Promise<LabTest[]> {
  const rows = await db
    .select()
    .from(services)
    .where(and(eq(services.station, "PATHOLOGY_LAB"), eq(services.isActive, true)));
  return rows.map((s) => toLabTest(s, knownKeys)).sort((a, b) => a.name.localeCompare(b.name));
}

/** The lab tests in THIS patient's package (person-specific list, else the camp's frozen package). */
export async function contractedLabTests(employeeId: string, campId: string, knownKeys: Set<string>): Promise<LabTest[]> {
  const [emp, campConfig, live] = await Promise.all([
    db.select({ assigned: employees.assignedServiceIds }).from(employees).where(eq(employees.id, employeeId)).limit(1),
    getCampServiceConfig(campId),
    db.select().from(services).where(eq(services.station, "PATHOLOGY_LAB")),
  ]);
  const ids = visitTests(emp[0]?.assigned, campConfig.serviceIds, campConfig.optionalServiceIds); // 0026
  const defs = new Map<string, SnapshotService>(live.map((s) => [s.id, { ...s, station: s.station as string }]));
  for (const s of campConfig.services) defs.set(s.id, s);
  return ids
    .map((id) => defs.get(id))
    .filter((s): s is SnapshotService => Boolean(s && s.station === "PATHOLOGY_LAB"))
    .map((s) => toLabTest(s, knownKeys));
}
