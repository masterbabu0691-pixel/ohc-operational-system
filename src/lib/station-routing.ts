// src/lib/station-routing.ts
// Maps contracted services to the DESKS that actually perform them (owner decision 25-11-2026).
// Phase 6 will make this mapping editable from the admin screen; until then these defaults apply.
import type { Station } from "@/lib/policy";

/** A service's station → the stations (desks) that must be created at check-in. */
const SERVICE_STATION_EXPANSION: Partial<Record<Station, Station[]>> = {
  // Height/weight at reception + BP/pulse/SpO2 at the Nurse-Vitals desk.
  VITALS_ANTHROPOMETRY: ["VITALS_ANTHROPOMETRY", "NURSING_STATION"],
  // The doctor service is performed by the Field Doctor (in camp) and the Office Doctor (post camp).
  DOCTOR_EXAMINATION: ["FIELD_DOCTOR_EXAM", "OFFICE_DOCTOR_REVIEW"],
  // Any blood/urine test needs sample collection at Phlebotomy before the lab result.
  PATHOLOGY_LAB: ["PHLEBOTOMY", "PATHOLOGY_LAB"],
};

/** Stations to create for a set of service stations (expanded, de-duplicated, stable order). */
export function stationsForServiceStations(serviceStations: readonly string[]): Station[] {
  const out: Station[] = [];
  for (const s of serviceStations) {
    for (const st of SERVICE_STATION_EXPANSION[s as Station] ?? [s as Station]) {
      if (!out.includes(st)) out.push(st);
    }
  }
  return out;
}

/**
 * Post-camp work (owner's model): laboratory results, office doctor review & sign-off, MRD.
 * These never make someone ESCAPED at the exit desk. DOCTOR_EXAMINATION is the old combined
 * doctor desk; it is no longer created, and old rows are not counted either.
 */
export const POST_CAMP_STATIONS: readonly Station[] = ["PATHOLOGY_LAB", "OFFICE_DOCTOR_REVIEW", "DOCTOR_EXAMINATION"];

export function isPostCampStation(station: string): boolean {
  return POST_CAMP_STATIONS.includes(station as Station);
}
