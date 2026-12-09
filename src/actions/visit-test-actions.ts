"use server";
// TESTS PER EMPLOYEE (owner decisions 02-12-2026)
//  * See / change one person's tests: Coordinator, Super Admin, doctors (field / office / examiner) at any time
//    (Coordinator until the camp is completed), Reception within 15 minutes of check-in. Reason required, logged.
//  * Client HR can only REQUEST a change for their own employees; Coordinator / Super Admin approves or rejects.
//    An approved request changes the client's plan (so it is not an "extra").
import { and, desc, eq, inArray } from "drizzle-orm";
import { nanoid } from "nanoid";
import { db } from "@/db";
import { camps, clients, doctorReviews, employees, services, stationChecklist, testChangeRequests, visitTestChanges } from "@/db/schema";
import { assertCampAccess, assertCampWritable, assertEmployeeInCamp, requireUser } from "@/lib/authz";
import { writeAudit } from "@/lib/audit";
import { ValidationError, cleanText, requireText, toActionError } from "@/lib/action-errors";
import { getCampServiceConfig } from "@/lib/camp-config";
import { allowedAddIds } from "@/lib/camp-powers";
import { checkInEditDecision, isClientScoped } from "@/lib/policy";
import { applyVisitTestChange, campTestCounts, type TestChangeSource } from "@/lib/visit-test-change";
import { extraTests, plannedTests, visitTests } from "@/lib/visit-tests";

// Owner 03-12-2026: doctors (field / office / examiner) no longer add or remove tests.
const CHANGE_ROLES = ["SUPER_ADMIN", "ADMIN", "CAMP_COORDINATOR", "RECEPTIONIST"] as const;
const DECIDE_ROLES = ["SUPER_ADMIN", "ADMIN", "CAMP_COORDINATOR"] as const;
const sourceOf = (role: string): TestChangeSource =>
  role === "SUPER_ADMIN" ? "SUPER_ADMIN" : role === "RECEPTIONIST" ? "RECEPTION" : role === "CAMP_COORDINATOR" || role === "ADMIN" ? "COORDINATOR" : "DOCTOR";

/** One person's tests: package tests (for everyone / selected only), other tests that can be added, what is done. */
export async function getVisitTestPanel(employeeId: string, campId: string) {
  try {
    const user = await requireUser([...CHANGE_ROLES]);
    await assertEmployeeInCamp(user, employeeId, campId);
    const cfg = await getCampServiceConfig(campId);
    const emp = (await db.select({ assigned: employees.assignedServiceIds, planned: employees.plannedServiceIds }).from(employees).where(eq(employees.id, employeeId)).limit(1))[0];
    const current = visitTests(emp?.assigned, cfg.serviceIds, cfg.optionalServiceIds);
    const plan = plannedTests(emp?.planned, cfg.serviceIds, cfg.optionalServiceIds);
    const extras = new Set(extraTests(current, plan));
    const done = new Set(
      (await db.select({ station: stationChecklist.station }).from(stationChecklist).where(and(eq(stationChecklist.employeeId, employeeId), eq(stationChecklist.arrivalStatus, "COMPLETED")))).map((r) => r.station as string)
    );
    const all = await db.select({ id: services.id, name: services.name, station: services.station, mainCategory: services.mainCategory, isActive: services.isActive }).from(services);
    const optional = new Set(cfg.optionalServiceIds);
    const inPackage = new Set(cfg.serviceIds);
    const tests = all
      .filter((s) => s.isActive || current.includes(s.id))
      .map((s) => ({
        id: s.id, name: s.name, station: s.station, category: s.mainCategory,
        inPackage: inPackage.has(s.id), selectedOnly: optional.has(s.id),
        has: current.includes(s.id), planned: plan.includes(s.id), extra: extras.has(s.id), done: done.has(s.station),
      }))
      .sort((a, b) => Number(b.inPackage) - Number(a.inPackage) || a.name.localeCompare(b.name));
    const log = await db
      .select({ serviceId: visitTestChanges.serviceId, action: visitTestChanges.action, source: visitTestChanges.source, isExtra: visitTestChanges.isExtra, reason: visitTestChanges.reason, byName: visitTestChanges.byName, at: visitTestChanges.createdAt })
      .from(visitTestChanges)
      .where(eq(visitTestChanges.employeeId, employeeId))
      .orderBy(desc(visitTestChanges.createdAt))
      .limit(30);
    return { tests, log };
  } catch (err) {
    return { tests: [], log: [], error: toActionError(err) };
  }
}

export async function changeVisitTest(input: { employeeId: string; campId: string; serviceId: string; action: "ADD" | "REMOVE"; reason: string }) {
  try {
    const user = await requireUser([...CHANGE_ROLES]);
    const { camp } = await assertEmployeeInCamp(user, input.employeeId, input.campId);
    await assertCampWritable(camp);
    if (input.action !== "ADD" && input.action !== "REMOVE") throw new ValidationError("Choose add or remove.");
    const reason = requireText(input.reason, "Reason");
    // Owner 09-12-2026: receptionist does not change tests (sends a request); coordinator / admin only within this
    // camp's tests; only Super Admin adds a test the camp does not have.
    if (user.role === "RECEPTIONIST") throw new ValidationError("Reception cannot change tests – use 'Request change' (goes to the Camp Coordinator).");
    if (input.action === "ADD" && user.role !== "SUPER_ADMIN") {
      const cfg = await getCampServiceConfig(input.campId);
      const snap = (await db.select({ snap: camps.configSnapshot }).from(camps).where(eq(camps.id, input.campId)).limit(1))[0]?.snap ?? null;
      if (!allowedAddIds(snap, cfg.serviceIds).includes(input.serviceId))
        throw new ValidationError("This test is not in this camp's list (nor pre-approved for camp day) – only Super Admin can add it.");
    }
    if (user.role === "CAMP_COORDINATOR") {
      const v = (await db.select({ checkedInAt: employees.checkedInAt, completedAt: camps.completedAt }).from(employees).innerJoin(camps, eq(camps.id, employees.campId)).where(eq(employees.id, input.employeeId)).limit(1))[0];
      const rule = checkInEditDecision(user.role, v?.checkedInAt ?? new Date(), v?.completedAt ?? null);
      if (!rule.ok) throw new ValidationError(rule.reason);
    }
    const r = await applyVisitTestChange(user, { ...input, reason, source: sourceOf(user.role) });
    return { success: true as const, extra: r.isExtra };
  } catch (err) {
    return { success: false as const, error: toActionError(err, "Could not change the test.") };
  }
}

// ---------------------------------------------------------------- client HR requests
/** Client HR: the package tests of one of their employees (which ones the person has). */
export async function getEmployeeTestsForClient(employeeId: string) {
  try {
    const user = await requireUser(["CLIENT_HR", "CLIENT_COORDINATOR"]);
    const emp = (await db.select({ campId: employees.campId, clientId: employees.clientId, assigned: employees.assignedServiceIds }).from(employees).where(eq(employees.id, employeeId)).limit(1))[0];
    if (!emp?.campId || emp.clientId !== user.assignedClientId) return [];
    await assertEmployeeInCamp(user, employeeId, emp.campId);
    const cfg = await getCampServiceConfig(emp.campId);
    const mine = new Set(visitTests(emp.assigned, cfg.serviceIds, cfg.optionalServiceIds));
    return cfg.services.map((s) => ({ id: s.id, name: s.name, has: mine.has(s.id), selectedOnly: cfg.optionalServiceIds.includes(s.id) }));
  } catch {
    return [];
  }
}

export async function requestTestChange(input: { employeeId: string; serviceId: string; action: "ADD" | "REMOVE"; note?: string }) {
  try {
    const user = await requireUser(["CLIENT_HR", "CLIENT_COORDINATOR"]);
    if (!user.assignedClientId) throw new ValidationError("Your login is not linked to a company.");
    const emp = (await db.select({ campId: employees.campId, clientId: employees.clientId, name: employees.fullName }).from(employees).where(eq(employees.id, input.employeeId)).limit(1))[0];
    if (!emp || emp.clientId !== user.assignedClientId || !emp.campId) throw new ValidationError("Employee not found.");
    const { camp } = await assertEmployeeInCamp(user, input.employeeId, emp.campId);
    if (input.action !== "ADD" && input.action !== "REMOVE") throw new ValidationError("Choose add or remove.");
    const srv = (await db.select({ id: services.id, name: services.name }).from(services).where(eq(services.id, input.serviceId)).limit(1))[0];
    if (!srv) throw new ValidationError("Test not found.");
    const open = await db.select({ id: testChangeRequests.id }).from(testChangeRequests).where(and(eq(testChangeRequests.employeeId, input.employeeId), eq(testChangeRequests.serviceId, srv.id), eq(testChangeRequests.status, "OPEN"))).limit(1);
    if (open.length) throw new ValidationError(`A request for ${srv.name} for ${emp.name} is already waiting.`);
    // 07-12-2026: the client may let its HR change things directly (Super Admin switch) – applied at once, logged,
    // unless the report is already signed (then it stays a request).
    const direct = (await db.select({ on: clients.hrCanEditEmployees }).from(clients).where(eq(clients.id, emp.clientId)).limit(1))[0]?.on;
    const signed = (await db.select({ s: doctorReviews.isSigned }).from(doctorReviews).where(eq(doctorReviews.employeeId, input.employeeId)).limit(1))[0]?.s;
    if (direct && !signed) {
      await assertCampWritable(camp);
      const cfg = await getCampServiceConfig(emp.campId);
      const cur = (await db.select({ planned: employees.plannedServiceIds }).from(employees).where(eq(employees.id, input.employeeId)).limit(1))[0];
      const plan = plannedTests(cur?.planned, cfg.serviceIds, cfg.optionalServiceIds);
      const nextPlan = input.action === "ADD" ? Array.from(new Set([...plan, srv.id])) : plan.filter((x) => x !== srv.id);
      await db.update(employees).set({ plannedServiceIds: nextPlan }).where(eq(employees.id, input.employeeId));
      await applyVisitTestChange(user, { employeeId: input.employeeId, campId: emp.campId, serviceId: srv.id, action: input.action, reason: `Client HR (${user.name})${cleanText(input.note) ? `: ${cleanText(input.note)!.slice(0, 300)}` : ""}`, source: "HR_REQUEST" });
      await writeAudit(user, { action: "TEST_CHANGED_BY_HR", entityType: "EMPLOYEE", entityId: input.employeeId, newState: { test: srv.name, action: input.action } });
      return { success: true as const, applied: true as const };
    }
    const id = `tcr_${nanoid(12)}`;
    await db.insert(testChangeRequests).values({
      id, clientId: user.assignedClientId, campId: emp.campId, employeeId: input.employeeId, serviceId: srv.id, action: input.action,
      note: cleanText(input.note)?.slice(0, 500) ?? null, requestedById: user.id, requestedByName: user.name,
    });
    await writeAudit(user, { action: "TEST_CHANGE_REQUESTED", entityType: "EMPLOYEE", entityId: input.employeeId, newState: { test: srv.name, action: input.action } });
    return { success: true as const };
  } catch (err) {
    return { success: false as const, error: toActionError(err, "Could not send the request.") };
  }
}

/** Requests: client HR sees their own company's, Vyora sees all (open first). */
export async function listTestChangeRequests(filter: "open" | "all" = "open") {
  try {
    const user = await requireUser([...DECIDE_ROLES, "CLIENT_HR", "CLIENT_COORDINATOR"]);
    const scope = isClientScoped(user.role) ? user.assignedClientId : null;
    if (isClientScoped(user.role) && !scope) return [];
    const where = and(
      ...(scope ? [eq(testChangeRequests.clientId, scope)] : []),
      ...(filter === "open" ? [eq(testChangeRequests.status, "OPEN")] : [])
    );
    return await db
      .select({
        id: testChangeRequests.id, action: testChangeRequests.action, status: testChangeRequests.status, note: testChangeRequests.note,
        requestedByName: testChangeRequests.requestedByName, decidedByName: testChangeRequests.decidedByName, decisionNote: testChangeRequests.decisionNote,
        createdAt: testChangeRequests.createdAt, decidedAt: testChangeRequests.decidedAt,
        employeeId: testChangeRequests.employeeId, campId: testChangeRequests.campId,
        employeeName: employees.fullName, empCode: employees.empCode, testName: services.name, clientName: clients.name, campName: camps.name,
      })
      .from(testChangeRequests)
      .innerJoin(employees, eq(employees.id, testChangeRequests.employeeId))
      .innerJoin(services, eq(services.id, testChangeRequests.serviceId))
      .innerJoin(clients, eq(clients.id, testChangeRequests.clientId))
      .innerJoin(camps, eq(camps.id, testChangeRequests.campId))
      .where(where)
      .orderBy(desc(testChangeRequests.createdAt))
      .limit(300);
  } catch {
    return [];
  }
}

export async function decideTestChangeRequest(input: { id: string; approve: boolean; note?: string }) {
  try {
    const user = await requireUser([...DECIDE_ROLES]);
    const r = (await db.select().from(testChangeRequests).where(eq(testChangeRequests.id, input.id)).limit(1))[0];
    if (!r || r.status !== "OPEN") throw new ValidationError("This request is already decided.");
    const { camp } = await assertEmployeeInCamp(user, r.employeeId, r.campId);
    const note = cleanText(input.note)?.slice(0, 500) ?? null;
    if (input.approve) {
      await assertCampWritable(camp);
      // The client changed its plan for this person: update the plan first, so the change is not an "extra".
      const cfg = await getCampServiceConfig(r.campId);
      const emp = (await db.select({ planned: employees.plannedServiceIds }).from(employees).where(eq(employees.id, r.employeeId)).limit(1))[0];
      const plan = plannedTests(emp?.planned, cfg.serviceIds, cfg.optionalServiceIds);
      const nextPlan = r.action === "ADD" ? Array.from(new Set([...plan, r.serviceId])) : plan.filter((id) => id !== r.serviceId);
      await db.update(employees).set({ plannedServiceIds: nextPlan }).where(eq(employees.id, r.employeeId));
      await applyVisitTestChange(user, { employeeId: r.employeeId, campId: r.campId, serviceId: r.serviceId, action: r.action as "ADD" | "REMOVE", reason: `Client request (${r.requestedByName})${r.note ? `: ${r.note}` : ""}`, source: "HR_REQUEST" });
    }
    await db.update(testChangeRequests).set({ status: input.approve ? "APPROVED" : "REJECTED", decidedByName: user.name, decisionNote: note, decidedAt: new Date() }).where(eq(testChangeRequests.id, r.id));
    await writeAudit(user, { action: input.approve ? "TEST_CHANGE_APPROVED" : "TEST_CHANGE_REJECTED", entityType: "EMPLOYEE", entityId: r.employeeId, newState: { requestId: r.id, note } });
    return { success: true as const };
  } catch (err) {
    return { success: false as const, error: toActionError(err, "Could not decide the request.") };
  }
}

/** Per-test counts for billing: assigned / done / extra (camp-day additions). */
export async function getCampTestCounts(campId: string) {
  try {
    const user = await requireUser([...DECIDE_ROLES, "MRD_OFFICER", "CLIENT_HR", "CLIENT_COORDINATOR"]);
    await assertCampAccess(user, campId);
    return await campTestCounts(campId);
  } catch {
    return [];
  }
}
