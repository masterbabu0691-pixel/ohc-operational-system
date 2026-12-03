"use server";
// 0028 CAMP-BASED STAFF ACCESS – Coordinator / Admin / Super Admin (and users given "staff_access"):
// assign camp-day staff to a camp, end their duty (signed out at once), allow them again, remove them.
// The Super Admin switches the rule on (off by default).
import { and, eq, inArray, sql } from "drizzle-orm";
import { nanoid } from "nanoid";
import { revalidatePath } from "next/cache";
import { db } from "@/db";
import { camps, campStaff, systemSettings, users } from "@/db/schema";
import { assertCampAccess, forgetCachedUser, requireUser, requireUserOrPermission } from "@/lib/authz";
import { writeAudit } from "@/lib/audit";
import { CAMP_STAFF_SETTING, campStaffAccessOn, forgetCampStaff, unassignedCampDayStaff } from "@/lib/camp-staff";
import { CAMP_DAY_ROLES, STAFF_ACCESS_ROLES } from "@/lib/policy";
import { ValidationError, toActionError } from "@/lib/action-errors";

const PERM = "staff_access";
/** End of today in India (sign-in allowed until then). */
function endOfTodayIst(): Date {
  const now = new Date();
  const ist = new Date(now.getTime() + 330 * 60000);
  const end = Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate(), 23, 59, 59) - 330 * 60000;
  return new Date(end);
}

export async function getCampStaff(campId: string) {
  try {
    const user = await requireUserOrPermission(STAFF_ACCESS_ROLES, PERM);
    const camp = await assertCampAccess(user, campId);
    const [assigned, all, campRow, on] = await Promise.all([
      db
        .select({ id: campStaff.id, userId: users.id, name: users.name, email: users.email, role: users.role, isActive: users.isActive, accessUntil: users.accessUntil, assignedAt: campStaff.assignedAt, assignedByName: campStaff.assignedByName, dutyEndedAt: campStaff.dutyEndedAt, dutyEndedByName: campStaff.dutyEndedByName })
        .from(campStaff)
        .innerJoin(users, eq(users.id, campStaff.userId))
        .where(eq(campStaff.campId, campId))
        .orderBy(users.role, users.name),
      db.select({ id: users.id, name: users.name, email: users.email, role: users.role }).from(users).where(and(inArray(users.role, [...CAMP_DAY_ROLES]), eq(users.isActive, true))).orderBy(users.role, users.name),
      db.select({ completedAt: camps.completedAt, name: camps.name }).from(camps).where(eq(camps.id, camp.id)).limit(1),
      campStaffAccessOn(),
    ]);
    return {
      on,
      isSuper: user.role === "SUPER_ADMIN",
      campName: campRow[0]?.name ?? "",
      campCompleted: Boolean(campRow[0]?.completedAt),
      assigned,
      available: all.filter((u) => !assigned.some((a) => a.userId === u.id)),
      unassigned: user.role === "SUPER_ADMIN" ? await unassignedCampDayStaff() : null,
    };
  } catch (err) {
    return { error: toActionError(err) } as const;
  }
}

export async function assignStaffToCamp(input: { campId: string; userIds: string[] }) {
  try {
    const actor = await requireUserOrPermission(STAFF_ACCESS_ROLES, PERM);
    await assertCampAccess(actor, input.campId);
    const ok = await db.select({ id: users.id, role: users.role }).from(users).where(inArray(users.id, input.userIds ?? []));
    const ids = ok.filter((u) => CAMP_DAY_ROLES.includes(u.role)).map((u) => u.id);
    if (!ids.length) throw new ValidationError("Choose camp staff (reception, nurse, phlebotomy, technicians, field doctor, desk staff).");
    await db
      .insert(campStaff)
      .values(ids.map((userId) => ({ id: `cst_${nanoid(10)}`, campId: input.campId, userId, assignedByName: actor.name })))
      .onConflictDoUpdate({ target: [campStaff.campId, campStaff.userId], set: { dutyEndedAt: null, dutyEndedByName: null } });
    ids.forEach((id) => forgetCampStaff(id));
    await writeAudit(actor, { action: "CAMP_STAFF_ASSIGNED", entityType: "CAMP", entityId: input.campId, newState: { userIds: ids } });
    revalidatePath("/coordinator");
    return { success: true as const, count: ids.length };
  } catch (err) {
    return { success: false as const, error: toActionError(err) };
  }
}

/** End duty: the people are signed out at once and cannot sign in again for this camp until allowed. */
export async function endStaffDuty(input: { campId: string; userIds: string[] }) {
  try {
    const actor = await requireUserOrPermission(STAFF_ACCESS_ROLES, PERM);
    await assertCampAccess(actor, input.campId);
    const ids = Array.from(new Set(input.userIds ?? [])).slice(0, 500);
    if (!ids.length) throw new ValidationError("Choose who ends duty.");
    const done = await db.update(campStaff).set({ dutyEndedAt: new Date(), dutyEndedByName: actor.name }).where(and(eq(campStaff.campId, input.campId), inArray(campStaff.userId, ids))).returning({ userId: campStaff.userId });
    const ended = done.map((d) => d.userId);
    if (ended.length) {
      // sign out everywhere now (token version), and forget any earlier "allow until"
      await db.update(users).set({ tokenVersion: sql`${users.tokenVersion} + 1`, accessUntil: null }).where(inArray(users.id, ended));
      ended.forEach((id) => { forgetCachedUser(id); forgetCampStaff(id); });
    }
    await writeAudit(actor, { action: "CAMP_STAFF_DUTY_ENDED", entityType: "CAMP", entityId: input.campId, newState: { userIds: ended } });
    revalidatePath("/coordinator");
    return { success: true as const, count: ended.length };
  } catch (err) {
    return { success: false as const, error: toActionError(err) };
  }
}

/** Allow again: duty re-opened (camp still running) or – camp completed – sign-in allowed until the end of today. */
export async function allowStaffAgain(input: { campId: string; userId: string }) {
  try {
    const actor = await requireUserOrPermission(STAFF_ACCESS_ROLES, PERM);
    await assertCampAccess(actor, input.campId);
    const camp = (await db.select({ completedAt: camps.completedAt }).from(camps).where(eq(camps.id, input.campId)).limit(1))[0];
    const row = (await db.select({ id: campStaff.id }).from(campStaff).where(and(eq(campStaff.campId, input.campId), eq(campStaff.userId, input.userId))).limit(1))[0];
    if (!row) throw new ValidationError("This person is not assigned to this camp.");
    let until: Date | null = null;
    if (camp?.completedAt) {
      until = endOfTodayIst();
      await db.update(users).set({ accessUntil: until }).where(eq(users.id, input.userId));
    } else {
      await db.update(campStaff).set({ dutyEndedAt: null, dutyEndedByName: null }).where(eq(campStaff.id, row.id));
    }
    forgetCampStaff(input.userId);
    forgetCachedUser(input.userId);
    await writeAudit(actor, { action: "CAMP_STAFF_ALLOWED", entityType: "CAMP", entityId: input.campId, newState: { userId: input.userId, until: until?.toISOString() ?? "duty re-opened" } });
    revalidatePath("/coordinator");
    return { success: true as const, until: until?.toISOString() ?? null };
  } catch (err) {
    return { success: false as const, error: toActionError(err) };
  }
}

export async function removeStaffFromCamp(input: { campId: string; userId: string }) {
  try {
    const actor = await requireUserOrPermission(STAFF_ACCESS_ROLES, PERM);
    await assertCampAccess(actor, input.campId);
    await db.delete(campStaff).where(and(eq(campStaff.campId, input.campId), eq(campStaff.userId, input.userId)));
    forgetCampStaff(input.userId);
    await writeAudit(actor, { action: "CAMP_STAFF_REMOVED", entityType: "CAMP", entityId: input.campId, newState: { userId: input.userId } });
    return { success: true as const };
  } catch (err) {
    return { success: false as const, error: toActionError(err) };
  }
}

/** Super Admin: switch camp-based staff access on / off for the whole system. */
export async function setCampStaffAccess(on: boolean) {
  try {
    const actor = await requireUser(["SUPER_ADMIN"]);
    const value = { on: Boolean(on) };
    await db.insert(systemSettings).values({ key: CAMP_STAFF_SETTING, value, updatedAt: new Date() }).onConflictDoUpdate({ target: systemSettings.key, set: { value, updatedAt: new Date() } });
    forgetCampStaff();
    await writeAudit(actor, { action: "CAMP_STAFF_ACCESS_SWITCHED", entityType: "SYSTEM_SETTING", entityId: CAMP_STAFF_SETTING, newState: value });
    return { success: true as const };
  } catch (err) {
    return { success: false as const, error: toActionError(err) };
  }
}
