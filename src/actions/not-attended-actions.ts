"use server";
// NOT ATTENDED (owner 15-12-2026): people on the client's list who never checked in, agency / contractor-wise,
// so HR can chase each agency. Super Admin / Admin / Camp Coordinator (camp they may access) and the client's
// HR / coordinator (own company only).
import { and, desc, eq, inArray, isNull, notInArray, or, sql } from "drizzle-orm";
import { db } from "@/db";
import { agencies, camps, employees } from "@/db/schema";
import { assertCampAccess, requireUser } from "@/lib/authz";
import { ValidationError, toActionError } from "@/lib/action-errors";
import { HIDDEN_CAMP_STATUSES } from "@/lib/camp-config";
import { isClientScoped } from "@/lib/policy";
import { writeAudit } from "@/lib/audit";

const ROLES = ["SUPER_ADMIN", "ADMIN", "CAMP_COORDINATOR", "CLIENT_HR", "CLIENT_COORDINATOR"] as const;

export interface NotAttendedPerson {
  empCode: string;
  name: string;
  department: string | null;
  designation: string | null;
  employeeType: string | null;
  shift: string | null;
  camp: string;
}
export interface NotAttendedGroup {
  agencyId: string;
  agency: string;
  total: number;
  notAttended: number;
  people: NotAttendedPerson[];
}

export async function getNotAttended(input: { campId?: string | null; clientId?: string | null }): Promise<{ ok: true; groups: NotAttendedGroup[] } | { ok: false; error: string }> {
  try {
    const user = await requireUser([...ROLES]);
    let campIds: string[];
    if (isClientScoped(user.role)) {
      // own company only; one camp or all its visible camps
      const list = await db.select({ id: camps.id }).from(camps)
        .where(and(eq(camps.clientId, user.assignedClientId!), notInArray(camps.status, HIDDEN_CAMP_STATUSES)));
      campIds = input.campId ? list.filter((c) => c.id === input.campId).map((c) => c.id) : list.map((c) => c.id);
      if (input.campId && !campIds.length) throw new ValidationError("Camp not found.");
    } else if (input.campId) {
      await assertCampAccess(user, input.campId);
      campIds = [input.campId];
    } else if (input.clientId && input.clientId !== "own" && (user.role === "SUPER_ADMIN" || user.role === "ADMIN")) {
      const list = await db.select({ id: camps.id }).from(camps).where(and(eq(camps.clientId, input.clientId), notInArray(camps.status, HIDDEN_CAMP_STATUSES)));
      campIds = list.map((c) => c.id);
    } else throw new ValidationError("Choose a camp.");
    if (!campIds.length) return { ok: true, groups: [] };

    const checkedIn = sql`(${employees.checkedInAt} is not null or ${employees.checkInStatus} = ${"CHECKED_IN"})`;
    const totals = await db
      .select({ agencyId: employees.agencyId, total: sql<number>`count(*)::int`, missing: sql<number>`count(*) filter (where not ${checkedIn})::int` })
      .from(employees).where(inArray(employees.campId, campIds)).groupBy(employees.agencyId);
    const rows = await db
      .select({
        agencyId: employees.agencyId, agency: agencies.name, empCode: employees.empCode, name: employees.fullName, department: employees.department,
        designation: employees.designation, employeeType: employees.employeeType, shift: employees.dutyShift, camp: camps.name,
      })
      .from(employees)
      .leftJoin(agencies, eq(agencies.id, employees.agencyId))
      .innerJoin(camps, eq(camps.id, employees.campId))
      .where(and(inArray(employees.campId, campIds), isNull(employees.checkedInAt), or(isNull(employees.checkInStatus), sql`${employees.checkInStatus} <> ${"CHECKED_IN"}`)))
      .orderBy(agencies.name, employees.empCode, desc(camps.startDate));

    const groups = new Map<string, NotAttendedGroup>();
    for (const t of totals) {
      const id = t.agencyId ?? "direct";
      groups.set(id, { agencyId: id, agency: "", total: t.total, notAttended: t.missing, people: [] });
    }
    for (const r of rows) {
      const id = r.agencyId ?? "direct";
      const g = groups.get(id)!;
      g.agency = r.agency ?? "Direct Payroll";
      g.people.push({ empCode: r.empCode, name: r.name, department: r.department, designation: r.designation, employeeType: r.employeeType, shift: r.shift, camp: r.camp });
    }
    const out = [...groups.values()].filter((g) => g.notAttended > 0).sort((a, b) => b.notAttended - a.notAttended);
    await writeAudit(user, { action: "NOT_ATTENDED_VIEWED", entityType: "CAMP", entityId: input.campId ?? `client:${user.assignedClientId ?? input.clientId}`, newState: { people: rows.length } });
    return { ok: true, groups: out };
  } catch (e) {
    return { ok: false, error: toActionError(e) };
  }
}
