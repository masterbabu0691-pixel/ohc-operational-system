// src/lib/camp-powers-apply.ts
// Database part of "move a test to its own desk" (owner 09-12-2026) – see camp-powers.ts. Not a server action.
// Works the same on the main system and on a camp laptop: every change is in tables the laptop uploads
// (employees, station_checklist, visit_test_changes); the camp's own list is sent with the upload (campSplits).
import { and, eq, inArray } from "drizzle-orm";
import { nanoid } from "nanoid";
import { db, withTransaction } from "@/db";
import { camps, employees, services, stationChecklist, visitTestChanges, type CampConfigSnapshot } from "@/db/schema";
import { ValidationError } from "@/lib/action-errors";
import { writeAudit } from "@/lib/audit";
import { snapshotAfterSplit, swapTest, type Split } from "@/lib/camp-powers";
import { stationsForServiceStations } from "@/lib/station-routing";
import { visitTests } from "@/lib/visit-tests";

export async function applyCampSplit(actor: { id: string; name: string; role: string }, campId: string, split: Split, opts: { sweep?: boolean } = {}) {
  const camp = (await db.select({ snap: camps.configSnapshot }).from(camps).where(eq(camps.id, campId)).limit(1))[0];
  const snap = camp?.snap as CampConfigSnapshot | null;
  if (!snap || !Array.isArray(snap.serviceIds)) throw new ValidationError("This camp has no frozen test list.");
  const defs = await db.select().from(services).where(inArray(services.id, [split.from, split.to]));
  const from = defs.find((s) => s.id === split.from), to = defs.find((s) => s.id === split.to);
  if (!from || !to) throw new ValidationError("Test not found.");
  if (!snap.serviceIds.includes(split.from)) {
    // a desk "takes over" sweep (opts.sweep) still moves people imported later with the old test
    if (!opts.sweep) {
      if (snap.serviceIds.includes(split.to)) return { moved: 0, alreadyDone: 0, already: true, fromName: from.name, toName: to.name };
      throw new ValidationError(`${from.name} is not a test of this camp.`);
    }
  }
  const fromDesks = stationsForServiceStations([String(from.station)]);
  const toDesks = stationsForServiceStations([String(to.station)]);
  if (toDesks.every((d) => fromDesks.includes(d))) throw new ValidationError(`${to.name} is done at the same desk – choose a test of its own desk.`);

  const people = await db
    .select({ id: employees.id, assigned: employees.assignedServiceIds, planned: employees.plannedServiceIds })
    .from(employees)
    .where(eq(employees.campId, campId));
  const rows = people.length
    ? await db.select({ e: stationChecklist.employeeId, st: stationChecklist.station, a: stationChecklist.arrivalStatus }).from(stationChecklist).where(eq(stationChecklist.campId, campId))
    : [];
  const desk = new Map(rows.map((r) => [`${r.e}|${r.st}`, String(r.a)]));
  const hasRows = new Set(rows.map((r) => r.e));
  const stationOf = new Map<string, string>([...snap.services.map((s) => [s.id, String(s.station)] as [string, string]), [to.id, String(to.station)]]);
  const optional = snap.optionalServiceIds ?? [];
  const newSnap = snapshotAfterSplit(snap, split, { id: to.id, code: to.code, name: to.name, mainCategory: to.mainCategory, subCategory: to.subCategory, station: String(to.station), schemaDefinition: to.schemaDefinition, isActive: to.isActive }, actor.name);
  const reason = `Moved to its own desk: ${from.name} → ${to.name}`;
  let moved = 0, alreadyDone = 0;

  await withTransaction(async (tx) => {
    for (const p of people) {
      const cur = visitTests(p.assigned, snap.serviceIds, optional);
      if (!cur.includes(split.from)) continue;
      // done at the old desk already → stays as it is (never touch a done test)
      if (fromDesks.some((d) => desk.get(`${p.id}|${d}`) === "COMPLETED")) {
        alreadyDone++;
        continue;
      }
      const after = swapTest(cur, split.from, split.to);
      const planned = p.planned && p.planned.length ? swapTest(p.planned, split.from, split.to) : p.planned;
      await tx.update(employees).set({ assignedServiceIds: after, plannedServiceIds: planned }).where(eq(employees.id, p.id));
      if (hasRows.has(p.id)) {
        // checked in: the new desk is waiting for them; the old desk closes (NA) when nothing else of theirs needs it
        await tx
          .insert(stationChecklist)
          .values(toDesks.map((station) => ({ id: `chk_${nanoid(10)}`, employeeId: p.id, campId, station, arrivalStatus: "PENDING" as const, isLocked: false })))
          .onConflictDoNothing();
        const stillNeeded = new Set(stationsForServiceStations(after.map((id) => stationOf.get(id) ?? "").filter(Boolean)));
        const close = fromDesks.filter((d) => !stillNeeded.has(d) && desk.has(`${p.id}|${d}`));
        if (close.length)
          await tx
            .update(stationChecklist)
            .set({ arrivalStatus: "NA" })
            .where(and(eq(stationChecklist.employeeId, p.id), eq(stationChecklist.campId, campId), inArray(stationChecklist.station, close), inArray(stationChecklist.arrivalStatus, ["PENDING", "ARRIVED"])));
      }
      const base = { employeeId: p.id, campId, source: (actor.role === "SUPER_ADMIN" ? "SUPER_ADMIN" : "COORDINATOR") as "SUPER_ADMIN" | "COORDINATOR", isExtra: false, reason, byUserId: actor.id, byName: actor.name };
      await tx.insert(visitTestChanges).values([
        { id: `vtc_${nanoid(10)}`, ...base, serviceId: split.from, action: "REMOVE" },
        { id: `vtc_${nanoid(10)}`, ...base, serviceId: split.to, action: "ADD" },
      ]);
      moved++;
    }
    await tx.update(camps).set({ configSnapshot: newSnap }).where(eq(camps.id, campId));
  });
  if (moved || JSON.stringify(newSnap.serviceIds) !== JSON.stringify(snap.serviceIds)) await writeAudit(actor, {
    action: "CAMP_TEST_SPLIT",
    entityType: "CAMP",
    entityId: campId,
    previousState: { serviceIds: snap.serviceIds },
    newState: { from: from.name, to: to.name, moved, alreadyDone, serviceIds: newSnap.serviceIds },
  });
  return { moved, alreadyDone, already: false, fromName: from.name, toName: to.name };
}

/** Main system, on upload from a camp laptop: the camp's list follows the laptop's splits (pre-approved ones only). */
export async function applyUploadedSplits(campId: string, splits: Split[], byName: string) {
  if (!splits?.length) return 0;
  const camp = (await db.select({ snap: camps.configSnapshot }).from(camps).where(eq(camps.id, campId)).limit(1))[0];
  let snap = camp?.snap as CampConfigSnapshot | null;
  if (!snap || !Array.isArray(snap.serviceIds)) return 0;
  const approved = snap.campPowers?.splits ?? [];
  let n = 0;
  for (const s of splits) {
    if (!approved.some((a) => a.from === s.from && a.to === s.to)) continue;
    if (!snap.serviceIds.includes(s.from)) continue;
    const to = (await db.select().from(services).where(eq(services.id, s.to)).limit(1))[0];
    snap = snapshotAfterSplit(snap, s, to ? { id: to.id, code: to.code, name: to.name, mainCategory: to.mainCategory, subCategory: to.subCategory, station: String(to.station), schemaDefinition: to.schemaDefinition, isActive: to.isActive } : null, `${byName} (camp laptop)`);
    n++;
  }
  if (n) await db.update(camps).set({ configSnapshot: snap }).where(eq(camps.id, campId));
  return n;
}

