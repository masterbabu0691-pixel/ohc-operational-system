// src/actions/exit-actions.ts
// Exit / check-out desk and the coordinator's live station board.
// Owner decision 24-11-2026: anyone who checks out with stations still pending is ESCAPED;
// the coordinator sees, in real time, how many and who missed each station.
"use server";

import { DONE_STATES, STATION_ORDER, notRequiredBeforeExit } from "@/lib/exit-rules";
import { and, eq, ilike, inArray, or, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { db } from "@/db";
import { agencies, employees, stationChecklist, users } from "@/db/schema";
import { AuthError, assertCampAccess, assertEmployeeInCamp, requireUser, assertCampWritable, forgetCachedUser } from "@/lib/authz";
import { writeAudit } from "@/lib/audit";
import { DESK_ASSIGNABLE_ROLES, EXIT_DESK_CODE, EXIT_DUTY_ASSIGN_ROLES, OVERSIGHT_READ_ROLES, UNLOCK_APPROVER_ROLES, canWorkExitDesk } from "@/lib/policy";

/** Reception roles, or staff given Exit desk duty (owner 05-12-2026). */
async function requireExitDesk() {
  const user = await requireUser();
  if (!canWorkExitDesk(user)) throw new AuthError("FORBIDDEN", "You do not have Exit desk duty. Ask Reception or the Coordinator.");
  return user;
}

/** Staff who can be given Exit desk duty, and who has it now (Reception / Coordinator / Admin / Super Admin). */
export async function getExitDutyStaff() {
  try {
    await requireUser(EXIT_DUTY_ASSIGN_ROLES);
    const list = await db
      .select({ id: users.id, name: users.name, role: users.role, assignedStation: users.assignedStation, extraStations: users.extraStations })
      .from(users)
      .where(and(eq(users.isActive, true), inArray(users.role, [...DESK_ASSIGNABLE_ROLES])))
      .orderBy(users.name);
    return { success: true as const, staff: list.map((u) => ({ id: u.id, name: u.name, role: u.role, onDuty: (u.extraStations ?? []).includes(EXIT_DESK_CODE) })) };
  } catch (err) {
    return { success: false as const, error: toActionError(err, "Could not load the staff list.") };
  }
}

/** Give or take away Exit desk duty. Only adds / removes the Exit desk – other desks stay as they are. Logged. */
export async function setExitDuty(input: { userId: string; on: boolean }) {
  try {
    const actor = await requireUser(EXIT_DUTY_ASSIGN_ROLES);
    const t = (await db.select({ id: users.id, role: users.role, isActive: users.isActive, extraStations: users.extraStations }).from(users).where(eq(users.id, String(input.userId))).limit(1))[0];
    if (!t || !t.isActive || !DESK_ASSIGNABLE_ROLES.includes(t.role)) throw new ValidationError("Exit desk duty can be given only to active staff (not doctors or admins).");
    const before = t.extraStations ?? [];
    const after = input.on ? Array.from(new Set([...before, EXIT_DESK_CODE])) : before.filter((d) => d !== EXIT_DESK_CODE);
    await db.update(users).set({ extraStations: after }).where(eq(users.id, t.id));
    forgetCachedUser(t.id);
    await writeAudit(actor, { action: input.on ? "EXIT_DUTY_GIVEN" : "EXIT_DUTY_REMOVED", entityType: "USER", entityId: t.id, previousState: { extraStations: before }, newState: { extraStations: after } });
    return { success: true as const };
  } catch (err) {
    return { success: false as const, error: toActionError(err, "Could not change Exit desk duty.") };
  }
}
import { ValidationError, cleanText, requireText, toActionError } from "@/lib/action-errors";

async function stationsForVisit(employeeId: string, campId: string) {
  const { codes: NOT_REQUIRED_BEFORE_EXIT, names } = await notRequiredBeforeExit();
  const rows = await db
    .select({ station: stationChecklist.station, arrivalStatus: stationChecklist.arrivalStatus })
    .from(stationChecklist)
    .where(and(eq(stationChecklist.employeeId, employeeId), eq(stationChecklist.campId, campId)));
  const stations = rows
    .map((r) => ({ station: r.station as string, status: r.arrivalStatus as string, name: names.get(r.station) ?? null }))
    .sort((a, b) => STATION_ORDER.indexOf(a.station) - STATION_ORDER.indexOf(b.station));
  const pending = stations
    .filter((s) => !DONE_STATES.has(s.status) && !NOT_REQUIRED_BEFORE_EXIT.has(s.station))
    .map((s) => s.station);
  return { stations, pending };
}

/** Exit desk lookup by UHID / Emp Code / kit barcode, or by name (up to 10 results). */
export async function findVisitsForExit(campId: string, query: string) {
  try {
    const user = await requireExitDesk();
    await assertCampAccess(user, campId);
    const q = String(query || "").trim();
    if (q.length < 2) return [];
    const upper = q.toUpperCase();
    const like = `%${q.replace(/[%_\\]/g, (m) => `\\${m}`)}%`;

    const visits = await db
      .select({
        id: employees.id,
        uhid: employees.uhid,
        empCode: employees.empCode,
        fullName: employees.fullName,
        department: employees.department,
        age: employees.age,
        gender: employees.gender,
        heightCm: employees.heightCm,
        weightKg: employees.weightKg,
        bmi: employees.bmi,
        dutyShift: employees.dutyShift,
        checkInStatus: employees.checkInStatus,
        exitStatus: employees.exitStatus,
        exitedAt: employees.exitedAt,
        exitedBy: employees.exitedBy,
        exitReason: employees.exitReason,
        missedStations: employees.missedStations,
      })
      .from(employees)
      .where(
        and(
          eq(employees.campId, campId),
          or(
            eq(employees.uhid, upper),
            eq(employees.empCode, upper),
            eq(employees.labKitBarcode, upper),
            eq(employees.barcode, upper),
            ilike(employees.fullName, like)
          )
        )
      )
      .limit(10);

    return await Promise.all(
      visits.map(async (v) => ({ ...v, ...(await stationsForVisit(v.id, campId)) }))
    );
  } catch (err: unknown) {
    console.error("findVisitsForExit error:", err);
    return [];
  }
}

/** Checks a person out. With pending stations a reason is required and they become ESCAPED. */
export async function confirmExit(params: { employeeId: string; campId: string; reason?: string }) {
  try {
    const user = await requireExitDesk();
    // Zero-internet camp: camp-day work happens on the camp server while the camp is linked.
    await assertCampWritable((await assertEmployeeInCamp(user, params.employeeId, params.campId)).camp);

    const visit = (
      await db
        .select({ checkInStatus: employees.checkInStatus, exitStatus: employees.exitStatus, fullName: employees.fullName })
        .from(employees)
        .where(eq(employees.id, params.employeeId))
        .limit(1)
    )[0];
    if (visit.checkInStatus !== "CHECKED_IN") throw new ValidationError(`${visit.fullName} was never checked in.`);
    if (visit.exitStatus) throw new ValidationError(`${visit.fullName} has already checked out (${visit.exitStatus}).`);

    const { pending } = await stationsForVisit(params.employeeId, params.campId);
    const reason = cleanText(params.reason);
    if (pending.length > 0 && !reason) {
      throw new ValidationError(
        `${pending.length} station(s) still pending (${pending.join(", ")}). Enter a reason to record this person as ESCAPED, or send them back.`
      );
    }
    const exitStatus = pending.length > 0 ? "ESCAPED" : "EXITED";

    await db
      .update(employees)
      .set({
        exitStatus,
        exitedAt: new Date(),
        exitedBy: user.name,
        exitReason: reason,
        missedStations: pending.length ? pending : null,
      })
      .where(eq(employees.id, params.employeeId));

    await writeAudit(user, {
      action: exitStatus === "ESCAPED" ? "VISIT_ESCAPED" : "VISIT_EXITED",
      entityType: "EMPLOYEE",
      entityId: params.employeeId,
      newState: { campId: params.campId, exitStatus, missedStations: pending, reason },
    });

    revalidatePath("/exit");
    revalidatePath("/coordinator");
    return { success: true, exitStatus, missedStations: pending };
  } catch (err: unknown) {
    return { success: false, error: toActionError(err) };
  }
}

/** Camp Coordinator / Super Admin: undo a check-out (e.g. the person came back). */
export async function reopenVisitAfterExit(params: { employeeId: string; campId: string; reason: string }) {
  try {
    const user = await requireUser(UNLOCK_APPROVER_ROLES);
    // Zero-internet camp: camp-day work happens on the camp server while the camp is linked.
    await assertCampWritable((await assertEmployeeInCamp(user, params.employeeId, params.campId)).camp);
    const reason = requireText(params.reason, "Reason");
    const previous = (
      await db
        .select({
          exitStatus: employees.exitStatus,
          exitedAt: employees.exitedAt,
          exitedBy: employees.exitedBy,
          exitReason: employees.exitReason,
          missedStations: employees.missedStations,
        })
        .from(employees)
        .where(eq(employees.id, params.employeeId))
        .limit(1)
    )[0];
    if (!previous.exitStatus) return { success: false, error: "This person has not checked out." };

    await db
      .update(employees)
      .set({ exitStatus: null, exitedAt: null, exitedBy: null, exitReason: null, missedStations: null })
      .where(eq(employees.id, params.employeeId));
    await writeAudit(user, {
      action: "VISIT_EXIT_REOPENED",
      entityType: "EMPLOYEE",
      entityId: params.employeeId,
      previousState: previous,
      newState: { reason },
    });
    revalidatePath("/exit");
    revalidatePath("/coordinator");
    return { success: true };
  } catch (err: unknown) {
    return { success: false, error: toActionError(err) };
  }
}

export interface BoardPerson {
  id: string;
  uhid: string;
  empCode: string;
  fullName: string;
  department: string | null;
  agencyName: string | null;
}

/** Real-time station board for the Camp Coordinator: counts and names per station. */
export async function getLiveStationBoard(campId: string) {
  try {
    const user = await requireUser(OVERSIGHT_READ_ROLES);
    await assertCampAccess(user, campId);

    const [visits, rows, preReg] = await Promise.all([
      db
        .select({
          id: employees.id,
          uhid: employees.uhid,
          empCode: employees.empCode,
          fullName: employees.fullName,
          department: employees.department,
          agencyName: agencies.name,
          exitStatus: employees.exitStatus,
          exitedAt: employees.exitedAt,
          exitReason: employees.exitReason,
          missedStations: employees.missedStations,
        })
        .from(employees)
        .leftJoin(agencies, eq(employees.agencyId, agencies.id))
        .where(and(eq(employees.campId, campId), eq(employees.checkInStatus, "CHECKED_IN"))),
      db
        .select({ employeeId: stationChecklist.employeeId, station: stationChecklist.station, status: stationChecklist.arrivalStatus })
        .from(stationChecklist)
        .where(eq(stationChecklist.campId, campId)),
      db
        .select({ n: sql<number>`count(*)::int` })
        .from(employees)
        .where(and(eq(employees.campId, campId), eq(employees.checkInStatus, "PRE_REGISTERED"))),
    ]);

    const byId = new Map(visits.map((v) => [v.id, v]));
    const person = (v: (typeof visits)[number]): BoardPerson => ({
      id: v.id,
      uhid: v.uhid,
      empCode: v.empCode,
      fullName: v.fullName,
      department: v.department,
      agencyName: v.agencyName,
    });

    const { codes: NOT_REQUIRED_BEFORE_EXIT, names: deskNames } = await notRequiredBeforeExit();
    const stationMap = new Map<
      string,
      { done: number; inQueue: BoardPerson[]; notArrived: BoardPerson[]; escaped: BoardPerson[]; total: number }
    >();
    for (const r of rows) {
      const v = byId.get(r.employeeId);
      if (!v) continue; // not checked in
      const s = stationMap.get(r.station) ?? { done: 0, inQueue: [], notArrived: [], escaped: [], total: 0 };
      s.total++;
      if (DONE_STATES.has(r.status)) s.done++;
      else if (v.exitStatus === "ESCAPED" && !NOT_REQUIRED_BEFORE_EXIT.has(r.station)) s.escaped.push(person(v));
      else if (r.status === "ARRIVED") s.inQueue.push(person(v));
      else s.notArrived.push(person(v));
      stationMap.set(r.station, s);
    }

    const stations = Array.from(stationMap.entries())
      .sort(([a], [b]) => {
        const ia = STATION_ORDER.indexOf(a);
        const ib = STATION_ORDER.indexOf(b);
        return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
      })
      .map(([station, s]) => ({
        station,
        name: deskNames.get(station) ?? null,
        postCamp: NOT_REQUIRED_BEFORE_EXIT.has(station),
        total: s.total,
        done: s.done,
        inQueueCount: s.inQueue.length,
        notArrivedCount: s.notArrived.length,
        escapedCount: s.escaped.length,
        inQueue: s.inQueue,
        notArrived: s.notArrived,
        escaped: s.escaped,
      }));

    const escapedVisits = visits
      .filter((v) => v.exitStatus === "ESCAPED")
      .map((v) => ({ ...person(v), exitedAt: v.exitedAt, exitReason: v.exitReason, missedStations: v.missedStations ?? [] }));

    return {
      generatedAt: new Date().toISOString(),
      summary: {
        preRegistered: preReg[0]?.n ?? 0,
        checkedIn: visits.length,
        inside: visits.filter((v) => !v.exitStatus).length,
        exited: visits.filter((v) => v.exitStatus === "EXITED").length,
        escaped: escapedVisits.length,
      },
      stations,
      escapedVisits,
    };
  } catch (err: unknown) {
    console.error("getLiveStationBoard error:", err);
    return null;
  }
}
