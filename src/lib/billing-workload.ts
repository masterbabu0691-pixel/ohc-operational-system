// src/lib/billing-workload.ts
// What a camp sends to billing (CRM): one row per checked-in person with agency, employee type, package
// and the tests ACTUALLY DONE. Owner 19-12-2026: "done = charge, not done = not charged, recommended or not".
// A test of the person's visit counts as done when:
//  - lab test (PATHOLOGY_LAB): it has a result, or the sample was collected and the result is still awaited
//    ("Not processed" and "sample not collected" = not done);
//  - a desk that records results / reports (X-ray, PFT, Audiometry, ECG, computerised vision, PFR …):
//    a result is saved for the person, or the desk is marked completed and the camp's report follows
//    ("Reports as attached"); completed with nothing saved = not done (e.g. the removed false PFT results);
//  - any other desk (vitals, nursing, doctor examination …): marked completed;
//  - a test with no desk (documents, cards): done once the person is checked in.
// A desk result saved for the person counts even when that test is not on their list (e.g. extra PFT done at camp);
// so does a lab test saved through "Add as Extra" on the lab screen (it has a result).
// "Not on company list" = done but not in what the company planned for the person (information only).
// Pure function – the server action loads the rows.

export interface BillingPersonIn {
  id: string;
  empCode: string;
  fullName: string;
  uhid: string;
  agencyId: string | null;
  agencyName: string | null;
  employeeType: string | null;
  /** The person's tests now (import / reception / camp-day changes); empty = the camp's tests for everyone. */
  visitServiceIds: string[];
  /** What the company planned for this person. */
  plannedServiceIds: string[];
  visitDate: string | null;
}

export interface BillingService {
  id: string;
  code: string;
  name: string;
  station: string | null;
}

export interface BillingPersonOut {
  empCode: string;
  name: string;
  uhid: string | null;
  ohcAgencyId: string | null;
  agencyName: string | null;
  employeeType: string | null;
  packageName: string | null;
  testsDone: string[];
  notPlanned: string[];
  testNames: Record<string, string>;
  visitDate: string | null;
}

export type LabStatus = "done" | "pending" | "awaited" | "not_processed" | "not_attended";

export interface DoneFacts {
  /** employeeId → station → arrival status (PENDING / ARRIVED / COMPLETED / SKIPPED / NA). */
  deskStatus: Map<string, Map<string, string>>;
  /** `${employeeId}|${station}` with a saved result (diagnostic record). */
  records: Set<string>;
  /** Stations whose results are saved as records (for this camp) – completed alone is not enough there. */
  recordStations: Set<string>;
  /** Stations whose report follows after sign-off for this camp ("Reports as attached"). */
  followsStations: Set<string>;
  /** employeeId → lab service id → status. */
  lab: Map<string, Map<string, LabStatus>>;
  /** employeeId → lab tests saved with a result through "Add as Extra" (kept on the lab result only). */
  labExtras?: Map<string, string[]>;
}

export const LAB_STATION = "PATHOLOGY_LAB";

/** True when the test was actually done for this person (see the rules at the top). */
export function isTestDone(personId: string, s: BillingService, f: DoneFacts): boolean {
  if (!s.station) return true;
  if (s.station === LAB_STATION) {
    const st = f.lab.get(personId)?.get(s.id);
    return st === "done" || st === "pending" || st === "awaited";
  }
  const desk = f.deskStatus.get(personId)?.get(s.station);
  if (desk === "NA" || desk === "SKIPPED") return false;
  if (f.records.has(`${personId}|${s.station}`)) return true;
  if (f.recordStations.has(s.station)) return desk === "COMPLETED" && f.followsStations.has(s.station);
  return desk === "COMPLETED";
}

export function buildBillingPersons(
  people: BillingPersonIn[],
  services: BillingService[],
  facts: DoneFacts,
  packageName: string | null,
): { persons: BillingPersonOut[]; noTests: string[] } {
  const byId = new Map(services.map((s) => [s.id, s]));
  // first test per desk (camp's own tests come first in `services`) – for results saved outside the person's list
  const byStation = new Map<string, BillingService>();
  for (const s of services) if (s.station && s.station !== LAB_STATION && !byStation.has(s.station)) byStation.set(s.station, s);
  const noTests: string[] = [];
  const persons = people.map((p) => {
    const planned = new Set(p.plannedServiceIds);
    const done: string[] = [];
    const notPlanned: string[] = [];
    const names: Record<string, string> = {};
    const visitStations = new Set(p.visitServiceIds.map((id) => byId.get(id)?.station).filter(Boolean) as string[]);
    const recorded = [...byStation.entries()].filter(([st]) => !visitStations.has(st) && facts.records.has(`${p.id}|${st}`)).map(([, s]) => s.id);
    const labExtras = new Set(facts.labExtras?.get(p.id) ?? []);
    for (const id of [...p.visitServiceIds, ...recorded, ...labExtras]) {
      const s = byId.get(id);
      if (!s || done.includes(s.code)) continue;
      names[s.code] = s.name; // names of all the person's tests – billing names what was NOT done in a package too
      if (!labExtras.has(id) && !isTestDone(p.id, s, facts)) continue;
      done.push(s.code);
      if (!planned.has(id)) notPlanned.push(s.code);
    }
    if (!done.length) noTests.push(p.empCode);
    return {
      empCode: p.empCode, name: p.fullName, uhid: p.uhid && !p.uhid.startsWith("PRE-") ? p.uhid : null,
      ohcAgencyId: p.agencyId, agencyName: p.agencyName, employeeType: p.employeeType, packageName,
      testsDone: done, notPlanned, testNames: names, visitDate: p.visitDate,
    };
  });
  return { persons, noTests };
}
