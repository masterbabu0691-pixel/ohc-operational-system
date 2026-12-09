// src/lib/camp-powers.ts
// Camp-day powers (owner 09-12-2026). Super Admin pre-approves per camp what the Camp Coordinator may do on camp day –
// also on a camp laptop with zero internet, where Super Admin cannot sign in:
//  * extra tests the coordinator may add to a person (logged; EXTRA when the client did not plan it)
//  * "split": a test moves to its own desk when the queue is long (e.g. PFR out of PFT). The camp then uses the new
//    desk's test instead of the old one: people still waiting are moved, reception gives the new desk to everyone
//    checked in later, and the old test's desk row is closed (NA) when nothing else needs it. Done tests stay.
// Pure helpers here; the database part is in camp-powers-apply.ts.
import type { CampConfigSnapshot } from "@/db/schema";

export type CampPowers = NonNullable<CampConfigSnapshot["campPowers"]>;
export type Split = { from: string; to: string };

export function powersOf(snap: CampConfigSnapshot | null | undefined): Required<Pick<CampPowers, "extraTests" | "splits" | "active">> {
  const p = snap?.campPowers ?? {};
  return { extraTests: p.extraTests ?? [], splits: p.splits ?? [], active: p.active ?? [] };
}

/** Swap one test for another in a list (keeps order, no duplicates). */
export function swapTest(list: string[] | null | undefined, from: string, to: string): string[] {
  const out: string[] = [];
  for (const id of list ?? []) {
    const v = id === from ? to : id;
    if (!out.includes(v)) out.push(v);
  }
  return out;
}

/** The camp snapshot after a split (idempotent: applying it twice changes nothing). */
export function snapshotAfterSplit(
  snap: CampConfigSnapshot,
  split: Split,
  toDef: CampConfigSnapshot["services"][number] | null,
  by: string,
  at = new Date().toISOString()
): CampConfigSnapshot {
  const p = powersOf(snap);
  const already = p.active.some((a) => a.from === split.from && a.to === split.to);
  const services = snap.services.some((s) => s.id === split.to) || !toDef ? snap.services : [...snap.services, toDef];
  return {
    ...snap,
    serviceIds: swapTest(snap.serviceIds, split.from, split.to),
    optionalServiceIds: snap.optionalServiceIds ? swapTest(snap.optionalServiceIds, split.from, split.to) : snap.optionalServiceIds,
    services,
    campPowers: { ...(snap.campPowers ?? {}), active: already ? p.active : [...p.active, { ...split, at, by }] },
  };
}

/** May this role use this split / add this test? Super Admin always; Coordinator / Admin only when pre-approved. */
export function maySplit(role: string, snap: CampConfigSnapshot | null | undefined, split: Split): boolean {
  if (role === "SUPER_ADMIN") return true;
  if (role !== "CAMP_COORDINATOR" && role !== "ADMIN") return false;
  return powersOf(snap).splits.some((s) => s.from === split.from && s.to === split.to);
}
export function allowedAddIds(snap: CampConfigSnapshot | null | undefined, campServiceIds: string[]): string[] {
  return Array.from(new Set([...campServiceIds, ...powersOf(snap).extraTests]));
}
