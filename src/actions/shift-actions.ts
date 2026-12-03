// src/actions/shift-actions.ts
// SHIFT-WISE MONITORING (owner 03-12-2026). For clients that need it, reception picks each person's duty shift
// (1st / 2nd / Night / General – Lists & Content). This view shows per shift who is not attended, in progress
// (with the desks still pending), done, or absconded (left with desks pending – same rule as the Exit desk),
// so the coordinator can call the right shift. Seen by Super Admin, Admin, Camp Coordinator, the client's HR /
// coordinator (own company only) and anyone the Super Admin gave "shift_view".
"use server";

import { and, desc, eq, isNull } from "drizzle-orm";
import { db } from "@/db";
import { agencies, camps, clients, employees, stationChecklist } from "@/db/schema";
import { assertCampAccess, clientScopeOf, requireUser, requireUserOrPermission } from "@/lib/authz";
import { writeAudit } from "@/lib/audit";
import { loadCms } from "@/lib/cms-store";
import { DONE_STATES, STATION_ORDER, notRequiredBeforeExit } from "@/lib/exit-rules";
import { SHIFT_SETTING_ROLES, SHIFT_VIEW_ROLES } from "@/lib/policy";
import { ATTENDED_OTHER_SITE } from "@/lib/visits";
import { ValidationError, toActionError } from "@/lib/action-errors";
import { revalidatePath } from "next/cache";

import { NO_SHIFT, type ShiftStatus } from "@/lib/shifts";

/** Camps the user may watch (client logins: their own company only). */
export async function getShiftCamps() {
  try {
    const user = await requireUserOrPermission(SHIFT_VIEW_ROLES, "shift_view");
    const scope = clientScopeOf(user);
    return await db
      .select({ id: camps.id, name: camps.name, clientName: clients.name, status: camps.status, startDate: camps.startDate, shiftMonitoring: clients.shiftMonitoring })
      .from(camps)
      .innerJoin(clients, eq(camps.clientId, clients.id))
      .where(and(isNull(camps.deletedAt), scope ? eq(camps.clientId, scope) : undefined))
      .orderBy(desc(camps.startDate))
      .limit(200);
  } catch {
    return [];
  }
}

export async function getShiftMonitor(campId: string) {
  try {
    const user = await requireUserOrPermission(SHIFT_VIEW_ROLES, "shift_view");
    const camp = await assertCampAccess(user, campId);
    const [client, visits, rows, cms, rules] = await Promise.all([
      db.select({ name: clients.name, shiftMonitoring: clients.shiftMonitoring }).from(clients).where(eq(clients.id, camp.clientId)).limit(1),
      db
        .select({
          id: employees.id,
          uhid: employees.uhid,
          empCode: employees.empCode,
          fullName: employees.fullName,
          department: employees.department,
          agencyName: agencies.name,
          dutyShift: employees.dutyShift,
          checkInStatus: employees.checkInStatus,
          checkedInAt: employees.checkedInAt,
          exitStatus: employees.exitStatus,
          exitedAt: employees.exitedAt,
          missedStations: employees.missedStations,
        })
        .from(employees)
        .leftJoin(agencies, eq(employees.agencyId, agencies.id))
        .where(eq(employees.campId, campId)),
      db
        .select({ employeeId: stationChecklist.employeeId, station: stationChecklist.station, status: stationChecklist.arrivalStatus })
        .from(stationChecklist)
        .where(eq(stationChecklist.campId, campId)),
      loadCms(),
      notRequiredBeforeExit(),
    ]);
    const pendingBy = new Map<string, string[]>();
    for (const r of rows) {
      if (DONE_STATES.has(r.status) || rules.codes.has(r.station)) continue;
      pendingBy.set(r.employeeId, [...(pendingBy.get(r.employeeId) ?? []), r.station]);
    }
    const order = (s: string) => (STATION_ORDER.indexOf(s) < 0 ? 99 : STATION_ORDER.indexOf(s));
    const deskName = (s: string) => rules.names.get(s) ?? s.replace(/_/g, " ");
    const people = visits.map((v) => {
      const pending = (pendingBy.get(v.id) ?? []).sort((a, b) => order(a) - order(b));
      let status: ShiftStatus;
      if (v.checkInStatus === ATTENDED_OTHER_SITE) status = "OTHER_SITE";
      else if (v.checkInStatus !== "CHECKED_IN") status = "NOT_ATTENDED";
      else if (v.exitStatus === "ESCAPED") status = "ABSCONDED";
      else if (v.exitStatus === "EXITED" || pending.length === 0) status = "DONE";
      else status = "IN_PROGRESS";
      const missed = v.exitStatus === "ESCAPED" ? (v.missedStations ?? pending) : pending;
      return {
        id: v.id,
        uhid: v.uhid,
        empCode: v.empCode,
        fullName: v.fullName,
        department: v.department,
        agencyName: v.agencyName,
        shift: v.dutyShift || NO_SHIFT,
        status,
        checkedInAt: v.checkedInAt,
        exitedAt: v.exitedAt,
        pendingDesks: status === "IN_PROGRESS" || status === "ABSCONDED" ? missed.map(deskName) : [],
      };
    });
    const shiftNames = [...cms.dutyShifts.map((s) => s.name), NO_SHIFT];
    for (const p of people) if (!shiftNames.includes(p.shift)) shiftNames.splice(shiftNames.length - 1, 0, p.shift);
    const count = (list: typeof people) => ({
      total: list.length,
      notAttended: list.filter((p) => p.status === "NOT_ATTENDED").length,
      inProgress: list.filter((p) => p.status === "IN_PROGRESS").length,
      done: list.filter((p) => p.status === "DONE").length,
      absconded: list.filter((p) => p.status === "ABSCONDED").length,
      otherSite: list.filter((p) => p.status === "OTHER_SITE").length,
    });
    const shifts = shiftNames
      .map((name) => ({ name, ...count(people.filter((p) => p.shift === name)) }))
      .filter((s) => s.total > 0 || s.name !== NO_SHIFT);
    // per desk and shift: how many are still pending (to send the right shift's people to the right desk)
    const deskShift: Record<string, Record<string, number>> = {};
    for (const p of people) if (p.status === "IN_PROGRESS") for (const d of p.pendingDesks) (deskShift[d] ??= {})[p.shift] = ((deskShift[d] ??= {})[p.shift] ?? 0) + 1;
    return {
      generatedAt: new Date().toISOString(),
      clientName: client[0]?.name ?? "",
      shiftMonitoring: Boolean(client[0]?.shiftMonitoring),
      canChangeSetting: SHIFT_SETTING_ROLES.includes(user.role),
      totals: count(people),
      shifts,
      deskShift,
      people,
    };
  } catch (err) {
    return { error: toActionError(err) } as const;
  }
}

/** Switch shift-wise monitoring on / off for the client of a camp (Super Admin, Admin, Camp Coordinator). */
export async function setShiftMonitoring(input: { clientId?: string; campId?: string; on: boolean }) {
  try {
    const user = await requireUser(SHIFT_SETTING_ROLES);
    let clientId = input.clientId;
    if (!clientId && input.campId) clientId = (await assertCampAccess(user, input.campId)).clientId;
    if (!clientId) throw new ValidationError("Client not found.");
    const before = (await db.select({ on: clients.shiftMonitoring }).from(clients).where(eq(clients.id, clientId)).limit(1))[0];
    if (!before) throw new ValidationError("Client not found.");
    await db.update(clients).set({ shiftMonitoring: Boolean(input.on) }).where(eq(clients.id, clientId));
    await writeAudit(user, { action: "SHIFT_MONITORING_CHANGED", entityType: "CLIENT", entityId: clientId, previousState: { shiftMonitoring: before.on }, newState: { shiftMonitoring: Boolean(input.on) } });
    revalidatePath("/coordinator");
    revalidatePath("/clients");
    return { success: true as const };
  } catch (err) {
    return { success: false as const, error: toActionError(err) };
  }
}
