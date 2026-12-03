// src/lib/camp-staff.ts
// 0028 CAMP-BASED STAFF ACCESS (owner decisions 03-12-2026). Used by sign-in, requireUser, assertCampAccess and the
// camp lists. Camp-day staff see only the camps they are assigned to; "End duty" or a completed camp blocks sign-in
// until the Coordinator / Admin allows them again. Switched on by the Super Admin (off = everyone as before).
import { and, eq, inArray, isNull, ne } from "drizzle-orm";
import { db } from "@/db";
import { camps, campStaff, systemSettings, users } from "@/db/schema";
import { CAMP_DAY_ROLES, type Role } from "@/lib/policy";

export const CAMP_STAFF_SETTING = "camp_staff_access";
const TTL_MS = 15_000;
const shared = globalThis as typeof globalThis & {
  __ohcCampStaffOn?: { on: boolean; at: number };
  __ohcCampStaffMemo?: Map<string, { d: AccessDecision; at: number }>;
};
const memo = (shared.__ohcCampStaffMemo ??= new Map());

export type AccessDecision = { limited: false } | { limited: true; allowed: boolean; campIds: string[]; message?: string };
export const DUTY_ENDED_MESSAGE = "Your duty has ended – ask the Camp Coordinator to allow you again.";

/** Call after any assignment / duty / approval change (or the switch). */
export function forgetCampStaff(userId?: string) {
  if (userId) memo.delete(userId);
  else memo.clear();
  if (!userId) shared.__ohcCampStaffOn = undefined;
}

export async function campStaffAccessOn(): Promise<boolean> {
  const c = shared.__ohcCampStaffOn;
  if (c && Date.now() - c.at < TTL_MS) return c.on;
  const row = (await db.select({ v: systemSettings.value }).from(systemSettings).where(eq(systemSettings.key, CAMP_STAFF_SETTING)).limit(1))[0];
  const on = Boolean((row?.v as { on?: boolean } | undefined)?.on);
  shared.__ohcCampStaffOn = { on, at: Date.now() };
  return on;
}

/**
 * Which camps this person may open. Not limited: every role except camp-day staff, the camp server, or the switch off.
 * Limited: running camps they are assigned to (duty not ended); plus – while the Coordinator's "allow until" lasts –
 * every camp they were assigned to.
 */
export async function staffAccess(user: { id: string; role: Role | string }): Promise<AccessDecision> {
  if (process.env.CAMP_SERVER === "1" || !CAMP_DAY_ROLES.includes(user.role as Role)) return { limited: false };
  if (!(await campStaffAccessOn())) return { limited: false };
  const m = memo.get(user.id);
  if (m && Date.now() - m.at < TTL_MS) return m.d;
  const [rows, u] = await Promise.all([
    db
      .select({ campId: campStaff.campId, dutyEndedAt: campStaff.dutyEndedAt, completedAt: camps.completedAt, status: camps.status })
      .from(campStaff)
      .innerJoin(camps, eq(camps.id, campStaff.campId))
      .where(and(eq(campStaff.userId, user.id), isNull(camps.deletedAt))),
    db.select({ until: users.accessUntil }).from(users).where(eq(users.id, user.id)).limit(1),
  ]);
  const running = rows.filter((r) => !r.dutyEndedAt && !r.completedAt && r.status !== "COMPLETED" && r.status !== "ARCHIVED").map((r) => r.campId);
  const approved = u[0]?.until && u[0].until > new Date();
  const campIds = Array.from(new Set(approved ? rows.map((r) => r.campId) : running));
  const d: AccessDecision = campIds.length
    ? { limited: true, allowed: true, campIds }
    : { limited: true, allowed: false, campIds: [], message: rows.length ? DUTY_ENDED_MESSAGE : "You are not assigned to a camp yet – ask the Camp Coordinator." };
  memo.set(user.id, { d, at: Date.now() });
  return d;
}

/** Camp-day staff with no running assignment (shown to the Super Admin before switching the rule on). */
export async function unassignedCampDayStaff(): Promise<number> {
  const staff = await db.select({ id: users.id }).from(users).where(and(inArray(users.role, [...CAMP_DAY_ROLES]), eq(users.isActive, true)));
  if (!staff.length) return 0;
  const withCamp = await db
    .selectDistinct({ userId: campStaff.userId })
    .from(campStaff)
    .innerJoin(camps, eq(camps.id, campStaff.campId))
    .where(and(isNull(campStaff.dutyEndedAt), isNull(camps.completedAt), isNull(camps.deletedAt), ne(camps.status, "COMPLETED")));
  const has = new Set(withCamp.map((x) => x.userId));
  return staff.filter((s) => !has.has(s.id)).length;
}
