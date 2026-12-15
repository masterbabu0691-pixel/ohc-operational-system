// src/lib/billing-workload.ts
// What a camp sends to billing (CRM): one row per checked-in person with agency, employee type, package
// and the tests actually done. A test counts as done when it is in the person's test list and its desk was
// not marked "not applicable" / "skipped" for that person (owner 15-12-2026: HR can dispute anything wrong).
// Pure function – the server action loads the rows.

export interface BillingPersonIn {
  id: string;
  empCode: string;
  fullName: string;
  uhid: string;
  agencyId: string | null;
  agencyName: string | null;
  employeeType: string | null;
  assignedServiceIds: string[] | null;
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
  testNames: Record<string, string>;
  visitDate: string | null;
}

const NOT_DONE = new Set(["NA", "SKIPPED"]);

export function buildBillingPersons(
  people: BillingPersonIn[],
  services: BillingService[],
  campServiceIds: string[],
  deskStatus: Map<string, Map<string, string>>, // employeeId → station → arrival status
  packageName: string | null,
): { persons: BillingPersonOut[]; noTests: string[] } {
  const byId = new Map(services.map((s) => [s.id, s]));
  const noTests: string[] = [];
  const persons = people.map((p) => {
    const ids = p.assignedServiceIds && p.assignedServiceIds.length ? p.assignedServiceIds : campServiceIds;
    const desks = deskStatus.get(p.id);
    const done: string[] = [];
    const names: Record<string, string> = {};
    for (const id of ids) {
      const s = byId.get(id);
      if (!s) continue;
      if (s.station && desks && NOT_DONE.has(desks.get(s.station) ?? "")) continue;
      if (!done.includes(s.code)) { done.push(s.code); names[s.code] = s.name; }
    }
    if (!done.length) noTests.push(p.empCode);
    return {
      empCode: p.empCode, name: p.fullName, uhid: p.uhid && !p.uhid.startsWith("PRE-") ? p.uhid : null,
      ohcAgencyId: p.agencyId, agencyName: p.agencyName, employeeType: p.employeeType, packageName,
      testsDone: done, testNames: names, visitDate: p.visitDate,
    };
  });
  return { persons, noTests };
}
