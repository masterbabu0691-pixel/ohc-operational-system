// src/lib/policy.ts
// Pure (DB-free) authorization policy shared by middleware, server actions and tests.
// Server actions are the security boundary; middleware routing is a UX convenience only.

import type { BuiltInStation, StationCode, roleEnum } from "@/db/schema";
import type { CustomDesk } from "@/lib/desks";

export type Role = (typeof roleEnum.enumValues)[number];
/** A built-in desk or a desk added in settings ("DESK_..."). */
export type Station = StationCode;
export type { BuiltInStation };

const isCustomDeskCode = (station: string) => station.startsWith("DESK_");

export const ALL_ROLES: readonly Role[] = [
  "SUPER_ADMIN",
  "ADMIN",
  "CLIENT_HR",
  "CLIENT_COORDINATOR",
  "CAMP_COORDINATOR",
  "RECEPTIONIST",
  "NURSE",
  "FIELD_DOCTOR",
  "OFFICE_DOCTOR",
  "DOCTOR_EXAMINER",
  "PHLEBOTOMIST",
  "LAB_TECHNICIAN",
  "DIAGNOSTIC_TECHNICIAN",
  "MRD_OFFICER",
  "AUDITOR",
  "SPECIALIST_DOCTOR",
  "DESK_STAFF",
  "PRINT_VENDOR",
];

export const ADMIN_ROLES: readonly Role[] = ["SUPER_ADMIN", "ADMIN"];
/** Roles that only ever see data belonging to their assigned client. */
export const CLIENT_SCOPED_ROLES: readonly Role[] = ["CLIENT_HR", "CLIENT_COORDINATOR"];
export const DOCTOR_ROLES: readonly Role[] = ["FIELD_DOCTOR", "OFFICE_DOCTOR", "DOCTOR_EXAMINER"];
/** Roles allowed to issue a final fitness determination / sign-off. */
export const SIGNING_DOCTOR_ROLES: readonly Role[] = ["OFFICE_DOCTOR", "DOCTOR_EXAMINER"];
export const FIELD_EXAM_ROLES: readonly Role[] = ["FIELD_DOCTOR", "DOCTOR_EXAMINER"];
/** Who keeps a saved (approved) signature: signing doctors and specialist doctors. */
export const SIGNATURE_ROLES: readonly Role[] = [...SIGNING_DOCTOR_ROLES, "SPECIALIST_DOCTOR"];
export const COORDINATOR_ROLES: readonly Role[] = [...ADMIN_ROLES, "CAMP_COORDINATOR"];
export const RECEPTION_ROLES: readonly Role[] = [...COORDINATOR_ROLES, "RECEPTIONIST"];
export const OVERSIGHT_READ_ROLES: readonly Role[] = [...COORDINATOR_ROLES, "AUDITOR"];
export const MRD_READ_ROLES: readonly Role[] = [
  ...OVERSIGHT_READ_ROLES,
  "MRD_OFFICER",
  "OFFICE_DOCTOR",
  "DOCTOR_EXAMINER",
  ...CLIENT_SCOPED_ROLES,
];
export const MRD_WRITE_ROLES: readonly Role[] = [...ADMIN_ROLES, "MRD_OFFICER"];

/**
 * Who may approve changes to data that has already been saved/locked (unlock requests,
 * direct overrides, re-check-in edits). Owner decision 24-11-2026: ADMIN is deliberately excluded.
 */
export const UNLOCK_APPROVER_ROLES: readonly Role[] = ["SUPER_ADMIN", "CAMP_COORDINATOR"];
/** Who may reopen a SIGNED doctor report for amendment: Super Admin only. */
export const SIGNED_REOPEN_ROLES: readonly Role[] = ["SUPER_ADMIN"];
/** Stations whose completed record is a signed medical determination. */
export const SIGNED_STATIONS: readonly Station[] = ["OFFICE_DOCTOR_REVIEW", "DOCTOR_EXAMINATION"];

/** Exit / check-out desk operators. */
export const EXIT_DESK_ROLES: readonly Role[] = RECEPTION_ROLES;
/** Owner 05-12-2026: Reception / Coordinator / Admin / Super Admin may give "Exit desk" duty to any staff member. */
export const EXIT_DESK_CODE = "EXIT_DESK";
export const EXIT_DUTY_ASSIGN_ROLES: readonly Role[] = RECEPTION_ROLES;
/** Who may confirm "same person" links (Vyora staff only, never client users). */
export const PERSON_LINK_ROLES: readonly Role[] = RECEPTION_ROLES;
/** Who may see a person's visits at OTHER clients (Vyora clinical + oversight staff, never client users). */
export const PERSON_HISTORY_ROLES: readonly Role[] = [...DOCTOR_ROLES, ...OVERSIGHT_READ_ROLES];

/** Whether a role may approve unlocking saved data at a given station. */
export function canApproveUnlock(role: string, station: Station): boolean {
  if (SIGNED_STATIONS.includes(station)) return hasRole(role, SIGNED_REOPEN_ROLES);
  return hasRole(role, UNLOCK_APPROVER_ROLES);
}
/** Every Vyora-side operational role (excludes client-side and auditor). */
export const CAMP_STAFF_ROLES: readonly Role[] = ALL_ROLES.filter(
  (r) => !CLIENT_SCOPED_ROLES.includes(r) && r !== "AUDITOR" && r !== "PRINT_VENDOR"
);

const DOCTOR_STATIONS: readonly Station[] = [
  "DOCTOR_EXAMINATION",
  "FIELD_DOCTOR_EXAM",
  "OFFICE_DOCTOR_REVIEW",
];

const STATION_OPERATORS: Record<BuiltInStation, readonly Role[]> = {
  REGISTRATION: ["RECEPTIONIST"],
  VITALS_ANTHROPOMETRY: ["RECEPTIONIST", "NURSE"],
  NURSING_STATION: ["NURSE"],
  VISION_SCREENING: ["NURSE", "DIAGNOSTIC_TECHNICIAN"],
  PHLEBOTOMY: ["PHLEBOTOMIST", "LAB_TECHNICIAN"],
  PATHOLOGY_LAB: ["LAB_TECHNICIAN"],
  CHEST_XRAY: ["DIAGNOSTIC_TECHNICIAN"],
  ECG: ["DIAGNOSTIC_TECHNICIAN"],
  SPIROMETRY_PFT: ["DIAGNOSTIC_TECHNICIAN"],
  AUDIOMETRY: ["DIAGNOSTIC_TECHNICIAN"],
  DOCTOR_EXAMINATION: ["DOCTOR_EXAMINER", "FIELD_DOCTOR", "OFFICE_DOCTOR"],
  FIELD_DOCTOR_EXAM: FIELD_EXAM_ROLES,
  OFFICE_DOCTOR_REVIEW: SIGNING_DOCTOR_ROLES,
};

const uniq = (roles: readonly Role[]): Role[] => Array.from(new Set(roles));

/**
 * Who may record data at a station. Doctor stations are restricted to doctors
 * (clinical authorship). Other stations also allow coordinators/admins to cover
 * staff shortages; the actor is always recorded from the session.
 */
export function stationWriteRoles(station: Station, desk?: CustomDesk): Role[] {
  if (isCustomDeskCode(station)) {
    // Desks added in settings: the chosen staff, or the desk's own new role (DESK_STAFF, pinned
    // to this desk by technicianStationAllowed), plus coordinators/admins to cover shortages.
    if (!desk || desk.code !== station || !desk.active) return [];
    const own: Role[] = desk.staffMode === "NEW_ROLE" ? ["DESK_STAFF"] : [...desk.operatorRoles];
    return uniq([...own, ...COORDINATOR_ROLES]);
  }
  const operators = STATION_OPERATORS[station as BuiltInStation] ?? [];
  if (DOCTOR_STATIONS.includes(station)) return uniq(operators);
  return uniq([...operators, ...COORDINATOR_ROLES]);
}

/**
 * Who may press "Mark as Arrived" (queue management). Owner decision 24-11-2026: on doctor
 * desks the Camp Coordinator and Super Admin may also manage arrival; findings and signing
 * stay doctors-only (stationWriteRoles).
 */
export function stationArrivalRoles(station: Station, desk?: CustomDesk): Role[] {
  const write = stationWriteRoles(station, desk);
  if (DOCTOR_STATIONS.includes(station)) return uniq([...write, "CAMP_COORDINATOR", "SUPER_ADMIN"]);
  return write;
}

/** Who may view a station queue / results. */
export function stationReadRoles(station: Station, desk?: CustomDesk): Role[] {
  if (isCustomDeskCode(station) && desk && desk.code === station && !desk.active) {
    // A switched-off desk: its old results stay readable for doctors and oversight.
    return uniq([...DOCTOR_ROLES, ...OVERSIGHT_READ_ROLES]);
  }
  return uniq([...stationWriteRoles(station, desk), ...DOCTOR_ROLES, ...OVERSIGHT_READ_ROLES]);
}

export function hasRole(role: string | null | undefined, allowed: readonly Role[]): boolean {
  return Boolean(role) && allowed.includes(role as Role);
}

export function isClientScoped(role: string): boolean {
  return CLIENT_SCOPED_ROLES.includes(role as Role);
}

/** Tenant isolation rule: client-side users only see their assigned client. */
export function canAccessClient(
  user: { role: string; assignedClientId: string | null | undefined; printClientIds?: string[] | null },
  clientId: string | null | undefined
): boolean {
  if (!clientId) return false;
  // 0035: a printing vendor reaches only the clients the Super Admin assigned to it
  if (user.role === "PRINT_VENDOR") return (user.printClientIds ?? []).includes(clientId);
  if (!isClientScoped(user.role)) return true;
  return Boolean(user.assignedClientId) && user.assignedClientId === clientId;
}

/** Only a SUPER_ADMIN may create, modify, unlock or elevate SUPER_ADMIN / ADMIN accounts. */
export function canManageUser(actorRole: string, targetRole: string | null | undefined): boolean {
  if (!hasRole(actorRole, ADMIN_ROLES)) return false;
  const privileged = targetRole === "SUPER_ADMIN" || targetRole === "ADMIN";
  if (privileged) return actorRole === "SUPER_ADMIN";
  return true;
}

/** Diagnostic technicians may be pinned to a single station; desk-staff logins always are. */
export function technicianStationAllowed(
  user: { role: string; assignedStation: string | null | undefined; extraStations?: string[] | null },
  station: Station
): boolean {
  const desks = technicianDesks(user);
  if (user.role === "DESK_STAFF") return desks.includes(station);
  if (user.role !== "DIAGNOSTIC_TECHNICIAN") return true;
  if (!desks.length) return true; // no desk set: every diagnostic desk (Super Admin should set one)
  return desks.includes(station);
}

/** The desks a technician / desk-staff account works: main desk + extra desks (0020). */
export function technicianDesks(user: { assignedStation?: string | null; extraStations?: string[] | null }): string[] {
  return Array.from(new Set([user.assignedStation, ...(user.extraStations ?? [])].filter((d): d is string => Boolean(d))));
}

/**
 * 0027 (owner 03-12-2026): the Coordinator / Admin / Super Admin may put ANY of these staff on any desk at any
 * time (e.g. a nurse on the PFT desk). Doctor desks are never given this way (medical findings and signing).
 */
export const DESK_ASSIGNABLE_ROLES: readonly Role[] = ["DIAGNOSTIC_TECHNICIAN", "NURSE", "PHLEBOTOMIST", "LAB_TECHNICIAN", "RECEPTIONIST", "DESK_STAFF"];
export function isDoctorStation(station: string): boolean {
  return DOCTOR_STATIONS.includes(station as Station);
}
/** A desk this staff member was given (main or extra desk) – never a doctor desk. */
export function assignedDeskAllowed(
  user: { role: string; assignedStation?: string | null; extraStations?: string[] | null },
  station: string
): boolean {
  return DESK_ASSIGNABLE_ROLES.includes(user.role as Role) && !isDoctorStation(station) && technicianDesks(user).includes(station);
}

/** May this person work the Exit desk? Reception roles always; other staff when given Exit desk duty. */
export function canWorkExitDesk(user: { role: string; assignedStation?: string | null; extraStations?: string[] | null }): boolean {
  return EXIT_DESK_ROLES.includes(user.role as Role) || (DESK_ASSIGNABLE_ROLES.includes(user.role as Role) && technicianDesks(user).includes(EXIT_DESK_CODE));
}

/** Who may give a technician their desk(s) — Coordinator too, for emergencies (owner 30-11-2026). */
export const DESK_ASSIGN_ROLES: readonly Role[] = ["SUPER_ADMIN", "ADMIN", "CAMP_COORDINATOR"];

/** 0027: things the Super Admin can allow a user on top of their role (Admin → Users). */
export const EXTRA_PERMISSIONS = [
  { key: "converter", label: "Excel converter", help: "Convert client Excel files and import them into a camp" },
  { key: "shift_view", label: "Shift monitoring", help: "See the shift-wise view (not attended / pending / absconded per shift)" },
  { key: "staff_access", label: "Staff access approval", help: "Assign staff to camps, end duty, allow sign-in again" },
  { key: "lab_not_processed", label: "Mark lab not processed", help: "Sample collected but a lab test could not be run (insufficient / haemolysed …) – per test, with a reason" },
] as const;
export type ExtraPermission = (typeof EXTRA_PERMISSIONS)[number]["key"];
/** Roles that see the shift monitoring view without a special permission (owner 03-12-2026). */
export const SHIFT_VIEW_ROLES: readonly Role[] = ["SUPER_ADMIN", "ADMIN", "CAMP_COORDINATOR", "CLIENT_HR", "CLIENT_COORDINATOR"];
/** 0028: camp-day staff – see only the camps they are assigned to (when the Super Admin switched it on). */
export const CAMP_DAY_ROLES: readonly Role[] = ["RECEPTIONIST", "NURSE", "PHLEBOTOMIST", "DIAGNOSTIC_TECHNICIAN", "FIELD_DOCTOR", "DOCTOR_EXAMINER", "DESK_STAFF"];
/** 0028: may assign staff to camps, end duty and allow sign-in again (plus users given "staff_access"). */
export const STAFF_ACCESS_ROLES: readonly Role[] = ["SUPER_ADMIN", "ADMIN", "CAMP_COORDINATOR"];
/** Roles that may switch shift-wise monitoring on / off for a client. */
export const SHIFT_SETTING_ROLES: readonly Role[] = ["SUPER_ADMIN", "ADMIN", "CAMP_COORDINATOR"];

/**
 * Editing a person's details AFTER check-in (owner decision 30-11-2026):
 * Receptionist within 15 minutes of the check-in, Camp Coordinator until the camp is completed,
 * Super Admin always. The UHID never changes.
 */
export const RECEPTIONIST_EDIT_MINUTES = 15;
export function checkInEditDecision(
  role: string,
  checkedInAt: Date | string | null | undefined,
  campCompletedAt: Date | string | null | undefined,
  now: Date = new Date()
): { ok: boolean; reason: string } {
  if (role === "SUPER_ADMIN") return { ok: true, reason: "" };
  if (role === "CAMP_COORDINATOR") {
    return campCompletedAt
      ? { ok: false, reason: "This camp is marked completed. Only the Super Admin can change details now." }
      : { ok: true, reason: "" };
  }
  if (role === "RECEPTIONIST") {
    const at = checkedInAt ? new Date(checkedInAt).getTime() : NaN;
    if (!Number.isNaN(at) && now.getTime() - at <= RECEPTIONIST_EDIT_MINUTES * 60_000) return { ok: true, reason: "" };
    return {
      ok: false,
      reason: `Reception can change details only within ${RECEPTIONIST_EDIT_MINUTES} minutes of check-in. Ask the Camp Coordinator.`,
    };
  }
  return { ok: false, reason: "Only Reception (15 minutes), the Camp Coordinator or the Super Admin can change details after check-in." };
}

/** Who may download the client Excel report (owner decision 27-11-2026). Client HR: own client only. */
export const EXCEL_ROLES: readonly Role[] = ["SUPER_ADMIN", "MRD_OFFICER", "CAMP_COORDINATOR", "CLIENT_HR"];

/** Who may print summaries / cards (client logins: signed reports of their own client only). */
export const PRINT_ROLES: readonly Role[] = Array.from(new Set<Role>([...MRD_READ_ROLES, ...SIGNING_DOCTOR_ROLES]));

/** Owner 16-12-2026: print centre (report sets + print status) – Vyora staff only, never client logins. */
export const PRINT_CENTRE_ROLES: readonly Role[] = ["SUPER_ADMIN", "ADMIN", "CAMP_COORDINATOR", "OFFICE_DOCTOR", "MRD_OFFICER", "PRINT_VENDOR"];
/** Owner 17-12-2026: hard-copy lab report handover (scan reports in, pending list, batches). */
export const LAB_HANDOVER_ROLES: readonly Role[] = ["SUPER_ADMIN", "ADMIN", "CAMP_COORDINATOR", "LAB_TECHNICIAN"];
/** Print Centre staff actions (e.g. remove from printed) – not the printing vendor. */
export const PRINT_CENTRE_STAFF_ROLES: readonly Role[] = ["SUPER_ADMIN", "ADMIN", "CAMP_COORDINATOR", "OFFICE_DOCTOR", "MRD_OFFICER"];

/** Phase 3C (owner decision 26-11-2026): who may edit the standard "normal" templates. */
export const TEMPLATE_EDIT_ROLES: readonly Role[] = ["SUPER_ADMIN", "OFFICE_DOCTOR"];

// ---------------------------------------------------------------------------
// Page routing (middleware UX layer)
// ---------------------------------------------------------------------------

const ALL_PAGES = [
  "/admin",
  "/clients",
  "/camps",
  "/reception",
  "/nurse",
  "/phlebotomy",
  "/lab",
  "/diagnostics",
  "/doctor",
  "/mrd",
  "/hr",
  "/coordinator",
  "/exit",
  "/templates",
  "/print",
  "/specialist",
  "/desk",
  "/shifts",
  "/camps/converter",
  "/reports",
  "/print-centre",
];

/** Ordered: the first entry is the role's landing page. */
export const ROUTE_PERMISSIONS: Record<Role, readonly string[]> = {
  SUPER_ADMIN: ALL_PAGES,
  ADMIN: ALL_PAGES,
  CAMP_COORDINATOR: [
    "/coordinator",
    "/camps",
    "/reception",
    "/nurse",
    "/phlebotomy",
    "/lab",
    "/diagnostics",
    "/doctor",
    "/mrd",
    "/exit",
    "/print",
    "/desk",
    "/shifts", "/camps/converter", "/reports", "/print-centre",
  ],
  FIELD_DOCTOR: ["/doctor/field", "/diagnostics", "/desk", "/shifts", "/camps/converter"],
  OFFICE_DOCTOR: ["/doctor/office", "/diagnostics", "/lab", "/mrd", "/templates", "/print", "/shifts", "/camps/converter", "/print-centre"],
  DOCTOR_EXAMINER: ["/doctor", "/diagnostics", "/lab", "/mrd", "/print", "/shifts", "/camps/converter"],
  NURSE: ["/nurse", "/desk", "/shifts", "/camps/converter", "/diagnostics", "/phlebotomy", "/lab", "/exit"],
  RECEPTIONIST: ["/reception", "/camps", "/exit", "/desk", "/shifts", "/camps/converter", "/nurse", "/diagnostics", "/phlebotomy", "/lab"],
  // 05-12-2026: "/exit" opens for staff, the server allows it only with Exit desk duty.
  PHLEBOTOMIST: ["/phlebotomy", "/desk", "/shifts", "/camps/converter", "/nurse", "/diagnostics", "/exit"],
  LAB_TECHNICIAN: ["/lab", "/phlebotomy", "/desk", "/shifts", "/camps/converter", "/nurse", "/diagnostics", "/exit"],
  DIAGNOSTIC_TECHNICIAN: ["/diagnostics", "/desk", "/shifts", "/camps/converter", "/nurse", "/phlebotomy", "/lab", "/exit"],
  MRD_OFFICER: ["/mrd", "/print", "/shifts", "/camps/converter", "/print-centre"],
  // Client logins land on their own HR dashboard (owner 02-12-2026); MRD list stays available.
  CLIENT_HR: ["/hr", "/mrd", "/print", "/shifts", "/camps/converter", "/reports"],
  CLIENT_COORDINATOR: ["/hr", "/mrd", "/print", "/shifts", "/camps/converter", "/reports"],
  AUDITOR: ["/admin", "/mrd", "/print", "/shifts", "/camps/converter"],
  SPECIALIST_DOCTOR: ["/specialist", "/shifts", "/camps/converter"],
  // 0035: printing press – Print Centre only
  PRINT_VENDOR: ["/print-centre"],
  // A desk added in settings with its own new role: only that desk (server pins the desk).
  // 0027: staff may also open the desk pages of desks the Coordinator gave them (the server checks the desk).
  DESK_STAFF: ["/desk", "/shifts", "/camps/converter", "/nurse", "/diagnostics", "/phlebotomy", "/lab", "/exit"],
};

function matchesPrefix(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(prefix + "/");
}

export function canAccessPath(role: string, pathname: string): boolean {
  if (pathname === "/") return true;
  const allowed = ROUTE_PERMISSIONS[role as Role];
  if (!allowed) return false;
  return allowed.some((p) => matchesPrefix(pathname, p));
}

export function landingPathForRole(role: string): string {
  return ROUTE_PERMISSIONS[role as Role]?.[0] ?? "/";
}
