// src/lib/authz.ts
// Server-side authorization boundary. Every server action must call one of these
// before reading or writing data. Client-side role checks are NOT security.
import { cache } from "react";
import { loadDesk } from "@/lib/desk-store";
import { and, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { camps, employees, users } from "@/db/schema";
import { getSession } from "@/lib/auth";
import { staffAccess } from "@/lib/camp-staff";
import {
  assignedDeskAllowed,
  canAccessClient,
  hasRole,
  isClientScoped,
  stationArrivalRoles,
  stationReadRoles,
  stationWriteRoles,
  technicianStationAllowed,
  technicianDesks,
  type Role,
  type Station,
} from "@/lib/policy";

export type AuthErrorCode = "UNAUTHENTICATED" | "FORBIDDEN" | "NOT_FOUND";

export class AuthError extends Error {
  constructor(public code: AuthErrorCode, message: string) {
    super(message);
    this.name = "AuthError";
  }
}

export interface AuthUser {
  id: string;
  name: string;
  email: string;
  role: Role;
  assignedClientId: string | null;
  /** 0035: clients a PRINT_VENDOR may print for. */
  printClientIds: string[];
  assignedStation: Station | null;
  extraStations: string[];
  /** 0027: given by the Super Admin on top of the role (e.g. "converter", "shift_view"). */
  extraPermissions: string[];
  qualification: string | null;
  registrationNumber: string | null;
  registrationCouncil: string | null;
}

// Speed (owner 30-11-2026): the database is far away (~100 ms per question), and every screen call
// used to ask it "who is this user?" and "which company owns this camp?" first. Both answers are kept
// in this server's memory for a few seconds. Any change made here (role, desk, password, block, unlock,
// signature, camp) forgets the entry at once; another server copy sees it within USER_TTL_MS.
const USER_TTL_MS = 15_000;
const CAMP_TTL_MS = 60_000;
type UserRow = {
  id: string;
  name: string;
  email: string;
  role: Role;
  assignedClientId: string | null;
  printClientIds: string[] | null;
  assignedStation: Station | null;
  extraStations: string[] | null;
  extraPermissions: string[] | null;
  isActive: boolean;
  tokenVersion: number;
  qualification: string | null;
  registrationNumber: string | null;
  registrationCouncil: string | null;
};
// One memory for the whole server process: screens (server actions) and API routes are bundled separately
// and would otherwise each keep their own copy (a change cleared in one would linger in the other).
const shared = globalThis as typeof globalThis & {
  __ohcUserMemo?: Map<string, { row: UserRow | null; at: number }>;
  __ohcCampMemo?: Map<string, { camp: CampRef | null; at: number }>;
};
const userMemo = (shared.__ohcUserMemo ??= new Map());
const campMemo = (shared.__ohcCampMemo ??= new Map());
/** Call after changing a user (role, desk, password, block/unlock, signature, sign-out of all devices). */
export function forgetCachedUser(userId?: string | null) {
  if (userId) userMemo.delete(userId);
  else userMemo.clear();
}
/** Call after changing a camp. */
export function forgetCachedCamp(campId?: string | null) {
  if (campId) campMemo.delete(campId);
  else campMemo.clear();
}

/**
 * Resolves the current user from the session cookie AND the database (kept in memory for 15 s).
 * Role/active status always come from the DB (never trusted from the token),
 * and a token_version mismatch revokes the session. Cached per request.
 */
export const getCurrentUser = cache(async (): Promise<AuthUser | null> => {
  const session = await getSession();
  if (!session) return null;

  const memo = userMemo.get(session.userId);
  const row = memo && Date.now() - memo.at < USER_TTL_MS ? memo.row : await loadUserRow(session.userId);
  if (!row || !row.isActive || row.tokenVersion !== session.tv) return null;

  return {
    id: row.id,
    name: row.name,
    email: row.email,
    role: row.role,
    assignedClientId: row.assignedClientId,
    printClientIds: Array.isArray(row.printClientIds) ? row.printClientIds : [],
    assignedStation: row.assignedStation,
    extraStations: Array.isArray(row.extraStations) ? row.extraStations : [],
    extraPermissions: Array.isArray(row.extraPermissions) ? row.extraPermissions : [],
    qualification: row.qualification,
    registrationNumber: row.registrationNumber,
    registrationCouncil: row.registrationCouncil,
  };
});

async function loadUserRow(userId: string): Promise<UserRow | null> {
  const rows = await db
    .select({
      id: users.id,
      name: users.name,
      email: users.email,
      role: users.role,
      assignedClientId: users.assignedClientId,
      printClientIds: users.printClientIds,
      assignedStation: users.assignedStation,
      extraStations: users.extraStations,
      extraPermissions: users.extraPermissions,
      isActive: users.isActive,
      tokenVersion: users.tokenVersion,
      qualification: users.qualification,
      registrationNumber: users.registrationNumber,
      registrationCouncil: users.registrationCouncil,
    })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  const row = (rows[0] as UserRow | undefined) ?? null;
  userMemo.set(userId, { row, at: Date.now() });
  return row;
}

/** Requires an authenticated, active user, optionally restricted to roles. */
export async function requireUser(allowed?: readonly Role[]): Promise<AuthUser> {
  const user = await getCurrentUser();
  if (!user) throw new AuthError("UNAUTHENTICATED", "Your session has expired. Please sign in again.");
  if (allowed && !hasRole(user.role, allowed)) {
    throw new AuthError("FORBIDDEN", "You are not authorized to perform this action.");
  }
  if (isClientScoped(user.role) && !user.assignedClientId) {
    throw new AuthError("FORBIDDEN", "This client account is not linked to a client. Contact an administrator.");
  }
  // 0028: camp-day staff whose duty ended (or whose camps are all completed) are signed out until allowed again.
  const access = await staffAccess(user);
  if (access.limited && !access.allowed) throw new AuthError("UNAUTHENTICATED", access.message ?? "Your duty has ended.");
  return user;
}

/**
 * Requires a user whose ROLE is in `roles`, or who was given `permission` by the Super Admin (0027).
 * The Super Admin always passes.
 */
export async function requireUserOrPermission(roles: readonly Role[], permission: string): Promise<AuthUser> {
  const user = await requireUser();
  if (user.role === "SUPER_ADMIN" || hasRole(user.role, roles) || user.extraPermissions.includes(permission)) return user;
  throw new AuthError("FORBIDDEN", "You are not authorized to perform this action. Ask the Super Admin for access.");
}

/** For list queries: the client id a user is restricted to, or null for unrestricted staff. */
export function clientScopeOf(user: AuthUser): string | null {
  return isClientScoped(user.role) ? user.assignedClientId : null;
}

export function assertClientAccess(user: AuthUser, clientId: string | null | undefined) {
  if (!canAccessClient(user, clientId)) {
    throw new AuthError("FORBIDDEN", "You are not authorized to access this client's records.");
  }
}

export interface CampRef {
  id: string;
  clientId: string;
  status: string;
  /** 0022: set while the camp runs on a camp server (zero-internet camp). */
  offlineLinkId?: string | null;
}

/** This server is a camp server (laptop at a zero-internet camp), set in .env.camp. */
export const IS_CAMP_SERVER = process.env.CAMP_SERVER === "1";

// Desks that keep working ONLINE while a camp runs on a camp server: they happen after the camp and
// never touch the camp server's records (owner 30-11-2026: lab results can arrive on day 2).
const ONLINE_DURING_OFFLINE_CAMP = new Set<string>(["PATHOLOGY_LAB", "OFFICE_DOCTOR_REVIEW"]);

/**
 * While a camp runs on a camp server, its camp-day work happens there; online it is view-only for those
 * desks (no two copies being changed). `station` = the desk being saved (omit for reception / exit / imports).
 */
export async function assertCampWritable(camp: CampRef, station?: string) {
  if (IS_CAMP_SERVER || !camp.offlineLinkId) return;
  if (station && ONLINE_DURING_OFFLINE_CAMP.has(station)) return;
  if (station && station.startsWith("DESK_")) {
    const desk = await loadDesk(station);
    if (desk?.timing === "POST") return;
  }
  throw new AuthError(
    "FORBIDDEN",
    "This camp is running on the camp server (zero-internet camp). Camp-day work is done there until the coordinator presses \"Camp finished\"."
  );
}

export async function assertCampAccess(user: AuthUser, campId: string | null | undefined): Promise<CampRef> {
  if (!campId) throw new AuthError("NOT_FOUND", "Camp not found.");
  const memo = campMemo.get(campId);
  let camp: CampRef | null | undefined = memo && Date.now() - memo.at < CAMP_TTL_MS ? memo.camp : undefined;
  if (camp === undefined) {
    const rows = await db
      .select({ id: camps.id, clientId: camps.clientId, status: camps.status, offlineLinkId: camps.offlineLinkId })
      .from(camps)
      .where(eq(camps.id, campId))
      .limit(1);
    camp = rows[0] ?? null;
    if (camp) campMemo.set(campId, { camp, at: Date.now() }); // missing camps are never remembered
  }
  // Recycle bin (0024): a deleted camp is not found for everyone until it is restored.
  if (!camp || camp.status === "DELETED") throw new AuthError("NOT_FOUND", "Camp not found.");
  assertClientAccess(user, camp.clientId);
  // 0028: camp-day staff open only the camps they are assigned to.
  const access = await staffAccess(user);
  if (access.limited && !access.campIds.includes(camp.id)) throw new AuthError("FORBIDDEN", "You are not assigned to this camp. Ask the Camp Coordinator.");
  return camp;
}

/** Ensures the employee exists, belongs to the camp, and the camp is accessible. */
export async function assertEmployeeInCamp(user: AuthUser, employeeId: string, campId: string) {
  const camp = await assertCampAccess(user, campId);
  const rows = await db
    .select({ id: employees.id, campId: employees.campId, clientId: employees.clientId })
    .from(employees)
    .where(eq(employees.id, employeeId))
    .limit(1);
  const emp = rows[0];
  if (!emp || emp.campId !== camp.id) {
    throw new AuthError("NOT_FOUND", "Employee not found in the selected camp.");
  }
  return { camp, employee: emp };
}

/** Ensures the employee exists and the user may access the employee's client. */
export async function assertEmployeeAccess(user: AuthUser, employeeId: string) {
  const rows = await db
    .select({ id: employees.id, campId: employees.campId, clientId: employees.clientId })
    .from(employees)
    .where(eq(employees.id, employeeId))
    .limit(1);
  const emp = rows[0];
  if (!emp) throw new AuthError("NOT_FOUND", "Employee not found.");
  assertClientAccess(user, emp.clientId);
  return emp;
}

/** Ensures every id belongs to the camp (used for bulk operations such as handovers). */
export async function assertEmployeesInCamp(user: AuthUser, employeeIds: string[], campId: string) {
  const camp = await assertCampAccess(user, campId);
  const unique = Array.from(new Set(employeeIds));
  if (unique.length === 0) return camp;
  const rows = await db
    .select({ id: employees.id })
    .from(employees)
    .where(and(eq(employees.campId, camp.id), inArray(employees.id, unique)));
  if (rows.length !== unique.length) {
    throw new AuthError("FORBIDDEN", "One or more selected employees do not belong to this camp.");
  }
  return camp;
}

/** For a desk added in settings, its settings (who works there); undefined for built-in desks. */
async function deskFor(station: Station) {
  return station.startsWith("DESK_") ? loadDesk(station) : undefined;
}

export async function requireStationWrite(station: Station, campId: string) {
  const user = await requireUser();
  // role allowed at this desk, or a desk the Coordinator / Admin gave this staff member (0027)
  if (!hasRole(user.role, stationWriteRoles(station, await deskFor(station))) && !assignedDeskAllowed(user, station)) {
    throw new AuthError("FORBIDDEN", "You are not authorized to perform this action.");
  }
  if (!technicianStationAllowed(user, station)) {
    throw new AuthError("FORBIDDEN", `Your account works ${technicianDesks(user).join(", ")}, not ${station}.`);
  }
  const camp = await assertCampAccess(user, campId);
  await assertCampWritable(camp, station);
  return { user, camp };
}

/** "Mark as Arrived" (queue management) — see stationArrivalRoles. */
export async function requireStationArrival(station: Station, campId: string) {
  const user = await requireUser();
  // role allowed at this desk, or a desk the Coordinator / Admin gave this staff member (0027)
  if (!hasRole(user.role, stationArrivalRoles(station, await deskFor(station))) && !assignedDeskAllowed(user, station)) {
    throw new AuthError("FORBIDDEN", "You are not authorized to perform this action.");
  }
  if (!technicianStationAllowed(user, station)) {
    throw new AuthError("FORBIDDEN", `Your account works ${technicianDesks(user).join(", ")}, not ${station}.`);
  }
  const camp = await assertCampAccess(user, campId);
  await assertCampWritable(camp, station);
  return { user, camp };
}

export async function requireStationRead(station: Station, campId: string) {
  const user = await requireUser();
  // role allowed at this desk, or a desk the Coordinator / Admin gave this staff member (0027)
  if (!hasRole(user.role, stationReadRoles(station, await deskFor(station))) && !assignedDeskAllowed(user, station)) {
    throw new AuthError("FORBIDDEN", "You are not authorized to perform this action.");
  }
  // A technician sees only the patients of their own desk(s) (owner 30-11-2026), not just saves.
  if (!technicianStationAllowed(user, station)) {
    throw new AuthError("FORBIDDEN", `Your account works ${technicianDesks(user).join(", ")}, not ${station}.`);
  }
  const camp = await assertCampAccess(user, campId);
  return { user, camp };
}

/** Display name for clinician identity on records (from the account, never the request). */
export function clinicianDisplayName(user: AuthUser): string {
  return user.qualification ? `${user.name}, ${user.qualification}` : user.name;
}
