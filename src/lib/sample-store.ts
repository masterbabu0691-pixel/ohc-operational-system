// src/lib/sample-store.ts
// Server-side: the added-samples list and which samples each patient needs.
import { eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { employees, services, systemSettings } from "@/db/schema";
import { getCampServiceConfig } from "@/lib/camp-config";
import { SAMPLES_CONFIG_KEY, neededSampleKeys, normalizeSamplesConfig, type SamplesConfig } from "@/lib/samples";

import { visitTests } from "@/lib/visit-tests";
export async function loadSamplesConfig(): Promise<SamplesConfig> {
  const row = await db.select({ value: systemSettings.value }).from(systemSettings).where(eq(systemSettings.key, SAMPLES_CONFIG_KEY)).limit(1);
  return normalizeSamplesConfig(row[0]?.value);
}

/** For each employee id: the added samples their package needs. */
export async function neededSamplesFor(campId: string, employeeIds: string[], config?: SamplesConfig): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  const cfg = config ?? (await loadSamplesConfig());
  if (!cfg.samples.length || !employeeIds.length) return out;
  const [campConfig, emps] = await Promise.all([
    getCampServiceConfig(campId),
    db.select({ id: employees.id, assigned: employees.assignedServiceIds }).from(employees).where(inArray(employees.id, employeeIds)),
  ]);
  const allIds = new Set<string>(campConfig.serviceIds);
  for (const e of emps) for (const id of (Array.isArray(e.assigned) ? e.assigned : [])) allIds.add(id);
  const codeOf = new Map<string, string>(campConfig.services.map((s) => [s.id, s.code]));
  const missing = Array.from(allIds).filter((id) => !codeOf.has(id));
  if (missing.length) for (const s of await db.select({ id: services.id, code: services.code }).from(services).where(inArray(services.id, missing))) codeOf.set(s.id, s.code);
  for (const e of emps) {
    const ids = visitTests(e.assigned, campConfig.serviceIds, campConfig.optionalServiceIds); // 0026
    out.set(e.id, neededSampleKeys(cfg, ids.map((id) => codeOf.get(id) ?? "").filter(Boolean)));
  }
  return out;
}
