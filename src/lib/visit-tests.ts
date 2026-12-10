// src/lib/visit-tests.ts
// Tests per employee (owner decisions 02-12-2026). Pure rules, unit-tested:
//  * A package test is either "for everyone" or "for selected employees only" (optional).
//  * A visit's tests = what was assigned to that person (import / reception / approved changes), otherwise the
//    package's "for everyone" tests.
//  * "Extras" = tests a person has now that were not in the client's plan for them (added on camp day) – billed later.

/** The package tests every employee gets (contracted tests minus the "selected only" ones). */
export function everyoneTests(packageServiceIds: string[], optionalServiceIds: string[] | null | undefined): string[] {
  const optional = new Set(optionalServiceIds ?? []);
  return packageServiceIds.filter((id) => !optional.has(id));
}

/** The tests a visit has right now. */
export function visitTests(
  assigned: string[] | null | undefined,
  packageServiceIds: string[],
  optionalServiceIds: string[] | null | undefined
): string[] {
  return assigned && assigned.length ? unique(assigned) : everyoneTests(packageServiceIds, optionalServiceIds);
}

/** What the client planned for this person: the import's plan, otherwise the "for everyone" tests. */
export function plannedTests(
  planned: string[] | null | undefined,
  packageServiceIds: string[],
  optionalServiceIds: string[] | null | undefined
): string[] {
  return planned && planned.length ? unique(planned) : everyoneTests(packageServiceIds, optionalServiceIds);
}

/** Tests the person has that the client did not plan (added on camp day). */
export function extraTests(current: string[], planned: string[]): string[] {
  const p = new Set(planned);
  return unique(current).filter((id) => !p.has(id));
}

/** Differences between two test lists (for the change log). */
export function testChanges(before: string[], after: string[]): { added: string[]; removed: string[] } {
  const b = new Set(before), a = new Set(after);
  return { added: unique(after).filter((id) => !b.has(id)), removed: unique(before).filter((id) => !a.has(id)) };
}

function unique(ids: string[]): string[] {
  return Array.from(new Set(ids.filter(Boolean)));
}

/**
 * Who may change a person's tests at check-in (owner 09-12-2026):
 *  - Super Admin: any test (adds tests the client did not order).
 *  - Admin / Camp Coordinator: only within this camp's tests (or tests the person already has).
 *  - Receptionist (owner 10-12-2026): like the coordinator – tick / untick within this camp's tests.
 */
export function allowedTestChange(role: string, before: string[], wanted: string[] | null | undefined, campServiceIds: string[]): { tests: string[]; refused: string[] } {
  if (!wanted || !wanted.length) return { tests: unique(before), refused: [] };
  if (role === "SUPER_ADMIN") return { tests: unique(wanted), refused: [] };
  if (role === "ADMIN" || role === "CAMP_COORDINATOR" || role === "RECEPTIONIST") {
    const ok = new Set([...campServiceIds, ...before]);
    return { tests: unique(wanted).filter((id) => ok.has(id)), refused: unique(wanted).filter((id) => !ok.has(id)) };
  }
  const b = new Set(before);
  return { tests: unique(before), refused: unique(wanted).filter((id) => !b.has(id)) };
}
