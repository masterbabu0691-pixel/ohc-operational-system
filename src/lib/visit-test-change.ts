// src/lib/visit-test-change.ts
// Adds or removes ONE test for ONE visit (owner decisions 02-12-2026). Used by reception / coordinator /
// super admin / doctor changes and by approved client-HR requests. Not a server action.
//  * ADD: the person gets the test's desk(s) (pending); if the client did not plan it, it is an EXTRA.
//  * REMOVE: refused once that test's desk has its result; otherwise its pending desk row goes away
//    (unless another remaining test still needs that desk).
//  * Every change is logged in visit_test_changes and the audit log.
import { and, eq, inArray, ne } from "drizzle-orm";
import { nanoid } from "nanoid";
import { withTransaction } from "@/db";
import { db } from "@/db";
import { employees, services, stationChecklist, visitTestChanges } from "@/db/schema";
import { writeAudit } from "@/lib/audit";
import { ValidationError } from "@/lib/action-errors";
import { getCampServiceConfig, resolveServices } from "@/lib/camp-config";
import { stationsForServiceStations } from "@/lib/station-routing";
import { plannedTests, visitTests } from "@/lib/visit-tests";

export type TestChangeSource = "RECEPTION" | "COORDINATOR" | "DOCTOR" | "SUPER_ADMIN" | "HR_REQUEST" | "IMPORT" | "PACKAGE_UPDATE";

export async function applyVisitTestChange(
  actor: { id: string; name: string; role: string },
  p: { employeeId: string; campId: string; serviceId: string; action: "ADD" | "REMOVE"; reason: string; source: TestChangeSource }
): Promise<{ isExtra: boolean; tests: string[] }> {
  const emp = (
    await db
      .select({ assigned: employees.assignedServiceIds, planned: employees.plannedServiceIds, campId: employees.campId })
      .from(employees)
      .where(eq(employees.id, p.employeeId))
      .limit(1)
  )[0];
  if (!emp || emp.campId !== p.campId) throw new ValidationError("Employee not found in this camp.");
  const srv = (await db.select({ id: services.id, name: services.name, station: services.station }).from(services).where(eq(services.id, p.serviceId)).limit(1))[0];
  if (!srv) throw new ValidationError("Test not found.");

  const cfg = await getCampServiceConfig(p.campId);
  const before = visitTests(emp.assigned, cfg.serviceIds, cfg.optionalServiceIds);
  const plan = plannedTests(emp.planned, cfg.serviceIds, cfg.optionalServiceIds);

  if (p.action === "ADD" && before.includes(srv.id)) throw new ValidationError(`${srv.name} is already in this person's tests.`);
  if (p.action === "REMOVE" && !before.includes(srv.id)) throw new ValidationError(`${srv.name} is not in this person's tests.`);

  const after = p.action === "ADD" ? [...before, srv.id] : before.filter((id) => id !== srv.id);
  const desksOf = async (ids: string[]) => stationsForServiceStations((await resolveServices(p.campId, ids)).map((s) => s.station));
  const testDesks = await desksOf([srv.id]);
  const stillNeeded = new Set(await desksOf(after));
  const isExtra = p.action === "ADD" && !plan.includes(srv.id);

  await withTransaction(async (tx) => {
    if (p.action === "REMOVE") {
      const drop = testDesks.filter((d) => !stillNeeded.has(d));
      if (drop.length) {
        const done = await tx
          .select({ station: stationChecklist.station })
          .from(stationChecklist)
          .where(and(eq(stationChecklist.employeeId, p.employeeId), inArray(stationChecklist.station, drop), eq(stationChecklist.arrivalStatus, "COMPLETED")));
        if (done.length) throw new ValidationError(`${srv.name} is already done for this person – it cannot be removed.`);
        await tx
          .delete(stationChecklist)
          .where(and(eq(stationChecklist.employeeId, p.employeeId), eq(stationChecklist.campId, p.campId), inArray(stationChecklist.station, drop), ne(stationChecklist.arrivalStatus, "COMPLETED")));
      }
    } else if (testDesks.length) {
      await tx
        .insert(stationChecklist)
        .values(testDesks.map((station) => ({ id: `chk_${nanoid(10)}`, employeeId: p.employeeId, campId: p.campId, station, arrivalStatus: "PENDING" as const, isLocked: false })))
        .onConflictDoNothing();
    }
    await tx.update(employees).set({ assignedServiceIds: after }).where(eq(employees.id, p.employeeId));
    await tx.insert(visitTestChanges).values({
      id: `vtc_${nanoid(10)}`, employeeId: p.employeeId, campId: p.campId, serviceId: srv.id, action: p.action, source: p.source,
      isExtra, reason: p.reason, byUserId: actor.id, byName: actor.name,
    });
  });
  await writeAudit(actor, {
    action: p.action === "ADD" ? "VISIT_TEST_ADDED" : "VISIT_TEST_REMOVED",
    entityType: "EMPLOYEE",
    entityId: p.employeeId,
    previousState: { tests: before },
    newState: { tests: after, test: srv.name, source: p.source, reason: p.reason, extra: isExtra },
  });
  return { isExtra, tests: after };
}

/** Per-test counts for billing: assigned / done / extra (camp-day additions). */
export async function campTestCounts(campId: string) {
  const cfg = await getCampServiceConfig(campId);
  const visits = await db
    .select({ id: employees.id, assigned: employees.assignedServiceIds, planned: employees.plannedServiceIds, status: employees.checkInStatus })
    .from(employees)
    .where(eq(employees.campId, campId));
  const doneRows = await db.select({ employeeId: stationChecklist.employeeId, station: stationChecklist.station }).from(stationChecklist).where(and(eq(stationChecklist.campId, campId), eq(stationChecklist.arrivalStatus, "COMPLETED")));
  const doneBy = new Map<string, Set<string>>();
  doneRows.forEach((d) => (doneBy.get(d.employeeId) ?? doneBy.set(d.employeeId, new Set()).get(d.employeeId)!).add(d.station));
  const ids = new Set<string>(cfg.serviceIds);
  visits.forEach((v) => (v.assigned ?? []).forEach((id) => ids.add(id)));
  const srv = ids.size ? await db.select({ id: services.id, name: services.name, station: services.station }).from(services).where(inArray(services.id, Array.from(ids))) : [];
  return srv.map((s) => {
    let assigned = 0, done = 0, extra = 0;
    for (const v of visits) {
      const cur = visitTests(v.assigned, cfg.serviceIds, cfg.optionalServiceIds);
      if (!cur.includes(s.id)) continue;
      assigned++;
      if (doneBy.get(v.id)?.has(s.station)) done++;
      if (!plannedTests(v.planned, cfg.serviceIds, cfg.optionalServiceIds).includes(s.id)) extra++;
    }
    return { serviceId: s.id, name: s.name, assigned, done, extra, selectedOnly: cfg.optionalServiceIds.includes(s.id) };
  }).filter((r) => r.assigned > 0);
}
