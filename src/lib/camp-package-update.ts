// src/lib/camp-package-update.ts
// Package change → running camp (owner decisions 04-12-2026). A camp freezes its tests when it is created; when the
// client's package changes later, the Coordinator / Admin / Super Admin may apply the change to a running camp and
// choose who gets an added test:
//   "upcoming_onsite" – not yet checked in + checked in and still on site (not exited)
//   "everyone"        – everyone in the camp, including people who already left
//   "past_only"       – only people already checked in (on site or exited); later check-ins do NOT get it
// "Selected employees only" tests are never given automatically. A test removed from the package goes from everyone
// who has not done it yet (done desks are never touched). Every person changed is logged (visit_test_changes).
import { and, eq, inArray, ne, sql } from "drizzle-orm";
import { nanoid } from "nanoid";
import { db, withTransaction } from "@/db";
import { camps, employees, services, stationChecklist, visitTestChanges } from "@/db/schema";
import { buildCampSnapshot, getCampServiceConfig } from "@/lib/camp-config";
import { stationsForServiceStations } from "@/lib/station-routing";
import { everyoneTests, visitTests } from "@/lib/visit-tests";
import { ValidationError } from "@/lib/action-errors";

export type PackageScope = "upcoming_onsite" | "everyone" | "past_only";
export type PackageDiff = {
  campId: string;
  campName: string;
  /** new tests for everyone (incl. tests that moved from "selected only" to "for everyone") */
  addedForEveryone: { id: string; name: string }[];
  /** new "selected employees only" tests (nobody gets them automatically) */
  addedSelectedOnly: { id: string; name: string }[];
  /** tests no longer in the package */
  removed: { id: string; name: string }[];
  changed: boolean;
};

export async function campPackageDiff(campId: string): Promise<PackageDiff> {
  const camp = (await db.select({ id: camps.id, name: camps.name, packageId: camps.packageId }).from(camps).where(eq(camps.id, campId)).limit(1))[0];
  if (!camp) throw new ValidationError("Camp not found.");
  const old = await getCampServiceConfig(campId);
  const neu = await buildCampSnapshot(camp.packageId, "package-update");
  const oldEvery = new Set(everyoneTests(old.serviceIds, old.optionalServiceIds));
  const newEvery = everyoneTests(neu.serviceIds, neu.optionalServiceIds ?? []);
  const names = new Map<string, string>([...old.services, ...neu.services].map((s) => [s.id, s.name]));
  const missing = [...neu.serviceIds, ...old.serviceIds].filter((id) => !names.has(id));
  if (missing.length) for (const s of await db.select({ id: services.id, name: services.name }).from(services).where(inArray(services.id, missing))) names.set(s.id, s.name);
  const nm = (id: string) => ({ id, name: names.get(id) ?? id });
  const addedForEveryone = newEvery.filter((id) => !oldEvery.has(id)).map(nm);
  const addedSelectedOnly = (neu.optionalServiceIds ?? []).filter((id) => !old.serviceIds.includes(id)).map(nm);
  const removed = old.serviceIds.filter((id) => !neu.serviceIds.includes(id)).map(nm);
  return { campId, campName: camp.name, addedForEveryone, addedSelectedOnly, removed, changed: addedForEveryone.length + addedSelectedOnly.length + removed.length > 0 };
}

export async function applyPackageToCamp(actor: { id: string; name: string }, campId: string, scope: PackageScope) {
  const camp = (await db.select({ id: camps.id, packageId: camps.packageId, offlineLinkId: camps.offlineLinkId, completedAt: camps.completedAt }).from(camps).where(eq(camps.id, campId)).limit(1))[0];
  if (!camp) throw new ValidationError("Camp not found.");
  if (camp.offlineLinkId) throw new ValidationError("This camp is running on the camp laptop – apply the change after it comes back.");
  if (camp.completedAt) throw new ValidationError("This camp is completed – its tests are not changed any more.");
  const diff = await campPackageDiff(campId);
  if (!diff.changed) return { diff, changedPeople: 0, desksAdded: 0, desksRemoved: 0 };

  const old = await getCampServiceConfig(campId);
  const neu = await buildCampSnapshot(camp.packageId, "package-update");
  const added = diff.addedForEveryone.map((a) => a.id);
  const removed = new Set(diff.removed.map((r) => r.id));
  const oldEvery = everyoneTests(old.serviceIds, old.optionalServiceIds);

  const people = await db
    .select({ id: employees.id, status: employees.checkInStatus, exit: employees.exitStatus, assigned: employees.assignedServiceIds, planned: employees.plannedServiceIds })
    .from(employees)
    .where(eq(employees.campId, campId));
  const inScope = (p: (typeof people)[number]) => {
    const checkedIn = p.status === "CHECKED_IN";
    if (scope === "everyone") return true;
    if (scope === "past_only") return checkedIn;
    return !checkedIn || !p.exit; // not yet checked in, or on site
  };
  const uniq = (a: string[]) => Array.from(new Set(a));
  const updates: { id: string; a: string[] | null; p: string[] | null }[] = [];
  const logRows: (typeof visitTestChanges.$inferInsert)[] = [];
  const addDeskFor: string[] = [];
  for (const p of people) {
    const getsAdded = added.length > 0 && inScope(p);
    let a = p.assigned && p.assigned.length ? [...p.assigned] : null;
    let pl = p.planned && p.planned.length ? [...p.planned] : null;
    // people OUTSIDE the scope whose tests come from the camp list: keep exactly what they had
    if (!getsAdded && added.length && !a) a = [...oldEvery];
    if (getsAdded && a) a = uniq([...a, ...added]);
    if (getsAdded && pl) pl = uniq([...pl, ...added]);
    if (a) a = a.filter((id) => !removed.has(id));
    if (pl) pl = pl.filter((id) => !removed.has(id));
    const same = JSON.stringify(a) === JSON.stringify(p.assigned && p.assigned.length ? p.assigned : null) && JSON.stringify(pl) === JSON.stringify(p.planned && p.planned.length ? p.planned : null);
    if (!same) updates.push({ id: p.id, a, p: pl });
    if (getsAdded) {
      for (const sid of added) logRows.push({ id: `vtc_${nanoid(10)}`, employeeId: p.id, campId, serviceId: sid, action: "ADD", source: "PACKAGE_UPDATE", isExtra: false, reason: `Package changed – applied to the camp (${scope})`, byUserId: actor.id, byName: actor.name });
      if (p.status === "CHECKED_IN") addDeskFor.push(p.id);
    }
    if (removed.size && p.status === "CHECKED_IN")
      for (const sid of removed) if (visitTests(p.assigned, old.serviceIds, old.optionalServiceIds).includes(sid))
        logRows.push({ id: `vtc_${nanoid(10)}`, employeeId: p.id, campId, serviceId: sid, action: "REMOVE", source: "PACKAGE_UPDATE", isExtra: false, reason: "Test removed from the package", byUserId: actor.id, byName: actor.name });
  }

  const deskOf = (ids: string[]) => stationsForServiceStations(neu.services.concat(old.services as typeof neu.services).filter((s) => ids.includes(s.id)).map((s) => s.station));
  const newDesks = deskOf(added);
  let desksAdded = 0;
  let desksRemoved = 0;
  await withTransaction(async (tx) => {
    // the camp's test list = the package now
    await tx.update(camps).set({ configSnapshot: neu, snapshotAt: new Date() }).where(eq(camps.id, campId));
    for (let i = 0; i < updates.length; i += 500)
      await tx.execute(sql`update employees e set assigned_service_ids = v.a, planned_service_ids = v.p
        from jsonb_to_recordset(${JSON.stringify(updates.slice(i, i + 500))}::jsonb) as v(id text, a jsonb, p jsonb) where e.id = v.id`);
    // checked-in people who get the new test: its desk(s), pending
    if (newDesks.length && addDeskFor.length)
      for (let i = 0; i < addDeskFor.length; i += 300) {
        const vals = addDeskFor.slice(i, i + 300).flatMap((employeeId) => newDesks.map((station) => ({ id: `chk_${nanoid(10)}`, employeeId, campId, station, arrivalStatus: "PENDING" as const, isLocked: false })));
        const r = await tx.insert(stationChecklist).values(vals).onConflictDoNothing().returning({ id: stationChecklist.id });
        desksAdded += r.length;
      }
    // removed tests: pending desks nobody needs any more go away (done desks are kept)
    const goneDesks = deskOf([...removed]);
    if (goneDesks.length) {
      const pending = await tx
        .select({ id: stationChecklist.id, employeeId: stationChecklist.employeeId, station: stationChecklist.station })
        .from(stationChecklist)
        .where(and(eq(stationChecklist.campId, campId), inArray(stationChecklist.station, goneDesks), ne(stationChecklist.arrivalStatus, "COMPLETED")));
      const after = new Map(updates.map((u) => [u.id, u.a]));
      const drop: string[] = [];
      for (const row of pending) {
        const p = people.find((x) => x.id === row.employeeId);
        const tests = visitTests(after.has(row.employeeId) ? after.get(row.employeeId) : p?.assigned, neu.serviceIds, neu.optionalServiceIds);
        if (!deskOf(tests).includes(row.station as never)) drop.push(row.id);
      }
      if (drop.length) {
        await tx.delete(stationChecklist).where(inArray(stationChecklist.id, drop));
        desksRemoved = drop.length;
      }
    }
    for (let i = 0; i < logRows.length; i += 500) await tx.insert(visitTestChanges).values(logRows.slice(i, i + 500));
  });
  return { diff, changedPeople: new Set([...updates.map((u) => u.id), ...addDeskFor]).size, desksAdded, desksRemoved };
}
