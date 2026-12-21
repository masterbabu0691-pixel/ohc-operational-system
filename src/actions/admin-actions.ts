// src/actions/admin-actions.ts
"use server";

import { db } from "@/db";
import {
  services,
  camps,
  clients,
  clientPackages,
  employees,
  stationChecklist,
  diagnosticRecords,
  doctorReviews,
  users,
  staffAttendance,
  staffDocuments,
  labParameterAliases,
  systemSettings,
  auditLogs,
  stationTypeEnum,
  roleEnum,
} from "@/db/schema";
import { eq, sql, and, desc, isNull, inArray, ilike, or, notInArray } from "drizzle-orm";
import { nanoid } from "nanoid";
import { revalidatePath } from "next/cache";
import { hashPassword } from "@/lib/password";
import { assertCampAccess, requireUser, forgetCachedUser } from "@/lib/authz";
import { writeAudit } from "@/lib/audit";
import {
  ADMIN_ROLES,
  CAMP_STAFF_ROLES,
  COORDINATOR_ROLES,
  DESK_ASSIGN_ROLES,
  EXTRA_PERMISSIONS,
  DESK_ASSIGNABLE_ROLES,
  EXIT_DESK_CODE,
  isDoctorStation,
  OVERSIGHT_READ_ROLES,
  canManageUser,
  isClientScoped,
  type Station,
} from "@/lib/policy";
import { assertKnownStation, loadDesk } from "@/lib/desk-store";
import { ValidationError, cleanText, toActionError } from "@/lib/action-errors";
import { loadSpecialistConfig } from "@/lib/specialist-config";
import { HIDDEN_CAMP_STATUSES, getCampServiceConfig } from "@/lib/camp-config";
import { purgeExpired } from "@/lib/recycle-bin";

const MIN_PASSWORD_LENGTH = 10;

// NOTE (Phase 1): unused actions `getAdminDashboardStats` and `getAdminCampRoster` were removed
// (no page referenced them; they loaded entire tables without authorization). See git history.

// 1. Services / Tests Catalog Management (CMS)
export async function getAdminServices() {
  try {
    await requireUser();
    return await db.select().from(services).orderBy(services.name);
  } catch {
    return [];
  }
}

export async function createOrUpdateService(data: {
  id?: string;
  code: string;
  name: string;
  mainCategory?: string;
  subCategory?: string;
  station: Station;
  fields: string[];
  isActive?: boolean;
}) {
  try {
    const actor = await requireUser(ADMIN_ROLES);
    const code = String(data.code || "").toUpperCase().trim();
    const name = String(data.name || "").trim();
    if (!code || !name) throw new ValidationError("Service code and name are required.");
    await assertKnownStation(String(data.station ?? ""));
    const fields = (data.fields || []).map((f) => String(f).trim()).filter(Boolean);

    const serviceId = data.id || `srv_${nanoid(8)}`;
    const defaultMain =
      data.mainCategory ||
      (data.station === "PATHOLOGY_LAB" || data.station === "PHLEBOTOMY"
        ? "PATHOLOGY"
        : data.station === "VITALS_ANTHROPOMETRY" ||
          data.station === "NURSING_STATION" ||
          data.station === "VISION_SCREENING"
        ? "VITALS_ANTHROPOMETRY"
        : data.station === "DOCTOR_EXAMINATION" ||
          data.station === "FIELD_DOCTOR_EXAM" ||
          data.station === "OFFICE_DOCTOR_REVIEW"
        ? "DOCTOR_FITNESS"
        : "DIAGNOSTICS");

    const defaultSub =
      data.subCategory ||
      (data.station === "PATHOLOGY_LAB"
        ? "Blood Test"
        : data.station === "CHEST_XRAY"
        ? "X-Ray"
        : data.station === "ECG"
        ? "ECG"
        : data.station === "SPIROMETRY_PFT"
        ? "Spirometry / PFT"
        : data.station === "AUDIOMETRY"
        ? "Audiometry"
        : "General");

    const previous = (await db.select().from(services).where(eq(services.code, code)).limit(1))[0] || null;

    await db
      .insert(services)
      .values({
        id: serviceId,
        code,
        name,
        mainCategory: defaultMain,
        subCategory: defaultSub,
        station: data.station,
        schemaDefinition: { fields },
        isActive: data.isActive ?? true,
      })
      .onConflictDoUpdate({
        target: services.code,
        set: {
          name,
          mainCategory: defaultMain,
          subCategory: defaultSub,
          station: data.station,
          schemaDefinition: { fields },
          isActive: data.isActive ?? true,
        },
      });

    // Auto-create default OCR alias entries for every parameter in a PATHOLOGY_LAB test
    if (data.station === "PATHOLOGY_LAB" && fields.length > 0) {
      for (const cleanLabel of fields) {
        const canonicalKey = cleanLabel
          .toLowerCase()
          .replace(/[^a-z0-9]+(.)/g, (_, chr) => chr.toUpperCase())
          .replace(/[^a-zA-Z0-9]/g, "");
        if (!canonicalKey) continue;

        await db
          .insert(labParameterAliases)
          .values({
            id: `alias_${nanoid(8)}`,
            canonicalKey,
            displayLabel: cleanLabel,
            aliases: [cleanLabel.toUpperCase()],
            updatedAt: new Date(),
          })
          .onConflictDoNothing();
      }
    }

    await writeAudit(actor, {
      action: previous ? "SERVICE_UPDATED" : "SERVICE_CREATED",
      entityType: "SERVICE",
      entityId: previous?.id || serviceId,
      previousState: previous,
      newState: { code, name, station: data.station, fields, isActive: data.isActive ?? true },
    });

    revalidatePath("/admin/services");
    revalidatePath("/clients");
    revalidatePath("/lab");
    return { success: true };
  } catch (err: unknown) {
    return { success: false, error: toActionError(err) };
  }
}

// 2. User & RBAC Management
export async function getAdminUsers() {
  try {
    await requireUser(ADMIN_ROLES);
    return await db
      .select({
        id: users.id,
        name: users.name,
        email: users.email,
        role: users.role,
        assignedStation: users.assignedStation,
        extraStations: users.extraStations,
        extraPermissions: users.extraPermissions,
        isActive: users.isActive,
        assignedClientId: users.assignedClientId,
        printClientIds: users.printClientIds,
        clientName: clients.name,
        qualification: users.qualification,
        registrationNumber: users.registrationNumber,
        specialty: users.specialty,
        registrationCouncil: users.registrationCouncil,
        lockedUntil: users.lockedUntil,
        lastLoginAt: users.lastLoginAt,
        // 0029: two-step login on (never the secret itself)
        twoStepOn: sql<boolean>`(${users.mfaEnabledAt} is not null)`,
        // 04-12-2026: camps this person is assigned to (camp-based staff access)
        camps: sql<{ id: string; name: string; ended: boolean }[] | null>`(select json_agg(json_build_object('id', c.id, 'name', c.name, 'ended', cs.duty_ended_at is not null) order by c.name)
          from camp_staff cs join camps c on c.id = cs.camp_id where cs.user_id = ${users.id} and c.deleted_at is null)`,
      })
      .from(users)
      .leftJoin(clients, eq(users.assignedClientId, clients.id))
      .orderBy(users.createdAt);
  } catch {
    return [];
  }
}

/** Extra desks of a technician: known desks only, without the main desk, no repeats. */
async function cleanExtraDesks(list: unknown, main: string | null): Promise<string[]> {
  const out: string[] = [];
  for (const d of Array.isArray(list) ? list : []) {
    const code = await assertKnownStation(String(d));
    if (code !== main && !out.includes(code)) out.push(code);
  }
  if (out.length && !main) throw new ValidationError("Choose the main desk first, then any extra desks.");
  return out;
}

/** Technicians and their desks — for the Coordinator's emergency desk change. */
export async function getTechnicianDesks() {
  try {
    await requireUser(DESK_ASSIGN_ROLES);
    return await db
      .select({ id: users.id, name: users.name, email: users.email, role: users.role, assignedStation: users.assignedStation, extraStations: users.extraStations, isActive: users.isActive })
      .from(users)
      // 0027: every staff member who can be put on a desk (technicians, nurses, phlebotomy, lab, reception, desk staff)
      .where(inArray(users.role, [...DESK_ASSIGNABLE_ROLES]))
      .orderBy(users.role, users.name);
  } catch {
    return [];
  }
}

/**
 * Change a technician's desk(s): Super Admin, Admin, or the Camp Coordinator in an emergency
 * (owner 30-11-2026). Technician accounts only; logged with old and new desks.
 */
export async function assignTechnicianDesks(input: { userId: string; assignedStation: string; extraStations?: string[] }) {
  try {
    const actor = await requireUser(DESK_ASSIGN_ROLES);
    const target = (
      await db
        .select({ id: users.id, role: users.role, assignedStation: users.assignedStation, extraStations: users.extraStations })
        .from(users)
        .where(eq(users.id, input.userId))
        .limit(1)
    )[0];
    if (!target || !DESK_ASSIGNABLE_ROLES.includes(target.role)) throw new ValidationError("Desks can be given here only to staff (not doctors or admins).");
    // 05-12-2026: Exit desk duty is not a station – kept as it was (given / removed on the Exit desk screen).
    const keepExit = (target.extraStations ?? []).includes(EXIT_DESK_CODE);
    input = { ...input, extraStations: (input.extraStations ?? []).filter((d) => d !== EXIT_DESK_CODE) };
    let assignedStation: string | null;
    let extraStations: string[];
    if (target.role === "DIAGNOSTIC_TECHNICIAN") {
      assignedStation = await assertKnownStation(String(input.assignedStation || ""));
      extraStations = await cleanExtraDesks(input.extraStations ?? [], assignedStation);
    } else {
      // Other staff keep their own work (and main desk, if any); these are the EXTRA desks they may also work.
      assignedStation = target.assignedStation ?? null;
      extraStations = [];
      for (const d of Array.isArray(input.extraStations) ? input.extraStations : []) {
        const code = await assertKnownStation(String(d));
        if (isDoctorStation(code)) throw new ValidationError("Doctor desks can only be worked by doctors.");
        if (code !== assignedStation && !extraStations.includes(code)) extraStations.push(code);
      }
    }
    if (keepExit) extraStations = [...extraStations, EXIT_DESK_CODE];
    await db.update(users).set({ assignedStation: assignedStation as Station | null, extraStations }).where(eq(users.id, target.id));
    // camp laptop: keep it through the 5-minute logins refresh from the main system (owner 21-12-2026)
    const { rememberLocalDesks } = await import("@/lib/camp-sync/server");
    await rememberLocalDesks(target.id, assignedStation, extraStations);
    forgetCachedUser(target.id);
    await writeAudit(actor, {
      action: "TECHNICIAN_DESKS_CHANGED",
      entityType: "USER",
      entityId: target.id,
      previousState: { assignedStation: target.assignedStation, extraStations: target.extraStations },
      newState: { assignedStation, extraStations },
    });
    revalidatePath("/admin/users");
    return { success: true };
  } catch (err: unknown) {
    return { success: false, error: toActionError(err, "Could not change the desks.") };
  }
}

/** Super Admin only: extra permissions on top of the role (0027), e.g. Excel converter, shift monitoring. */
export async function setUserPermissions(input: { userId: string; permissions: string[] }) {
  try {
    const actor = await requireUser(["SUPER_ADMIN"]);
    const known = new Set<string>(EXTRA_PERMISSIONS.map((p) => p.key));
    const permissions = Array.from(new Set((input.permissions ?? []).filter((p) => known.has(p))));
    const target = (await db.select({ id: users.id, extraPermissions: users.extraPermissions }).from(users).where(eq(users.id, input.userId)).limit(1))[0];
    if (!target) throw new ValidationError("User not found.");
    await db.update(users).set({ extraPermissions: permissions }).where(eq(users.id, target.id));
    forgetCachedUser(target.id);
    await writeAudit(actor, { action: "USER_PERMISSIONS_CHANGED", entityType: "USER", entityId: target.id, previousState: { extraPermissions: target.extraPermissions }, newState: { extraPermissions: permissions } });
    revalidatePath("/admin/users");
    return { success: true as const };
  } catch (err: unknown) {
    return { success: false as const, error: toActionError(err, "Could not change the permissions.") };
  }
}

export async function createOrUpdateUser(data: {
  name: string;
  email: string;
  password?: string;
  role: (typeof roleEnum.enumValues)[number];
  assignedClientId?: string;
  /** 0035: Print Vendor – the clients it may print for. */
  printClientIds?: string[];
  assignedStation?: Station | null;
  /** Technicians: more desks besides the main one (undefined = keep as saved). */
  extraStations?: string[];
  isActive?: boolean;
  qualification?: string;
  registrationNumber?: string;
  registrationCouncil?: string;
  /** Specialist doctors: their specialty (from the Super Admin's list). */
  specialty?: string;
}) {
  try {
    const actor = await requireUser(ADMIN_ROLES);

    const cleanEmail = String(data.email || "").toLowerCase().trim();
    const name = String(data.name || "").trim();
    if (!name || !cleanEmail.includes("@")) throw new ValidationError("A valid name and email are required.");
    if (!roleEnum.enumValues.includes(data.role)) throw new ValidationError("Invalid role.");

    const existing = (
      await db
        .select({
          id: users.id,
          role: users.role,
          isActive: users.isActive,
          assignedClientId: users.assignedClientId,
          passwordHash: users.passwordHash,
          name: users.name,
          qualification: users.qualification,
          registrationNumber: users.registrationNumber,
          specialty: users.specialty,
          registrationCouncil: users.registrationCouncil,
          assignedStation: users.assignedStation,
        })
        .from(users)
        .where(eq(users.email, cleanEmail))
        .limit(1)
    )[0];

    // Privilege rules: only a Super Admin can create/modify/elevate admin accounts.
    if (!canManageUser(actor.role, data.role) || (existing && !canManageUser(actor.role, existing.role))) {
      throw new ValidationError("Only a Super Admin can create or modify administrator accounts.");
    }
    if (existing && existing.id === actor.id) {
      if (data.role !== existing.role) throw new ValidationError("You cannot change your own role.");
      if (data.isActive === false) throw new ValidationError("You cannot deactivate your own account.");
    }

    const assignedClientId = isClientScoped(data.role) ? cleanText(data.assignedClientId) : null;
    if (isClientScoped(data.role) && !assignedClientId) {
      throw new ValidationError("Client-side accounts must be linked to a client.");
    }
    if (assignedClientId) {
      const c = await db.select({ id: clients.id }).from(clients).where(eq(clients.id, assignedClientId)).limit(1);
      if (c.length === 0) throw new ValidationError("Selected client does not exist.");
    }
    // 0035 (owner 17-12-2026): a printing vendor prints only for the clients ticked here
    const printClientIds = data.role === "PRINT_VENDOR" ? Array.from(new Set((data.printClientIds ?? []).map((x) => String(x).trim()).filter(Boolean))) : [];
    if (data.role === "PRINT_VENDOR") {
      if (!printClientIds.length) throw new ValidationError("Tick the clients this printing vendor may print for.");
      const found = await db.select({ id: clients.id }).from(clients).where(inArray(clients.id, printClientIds));
      if (found.length !== printClientIds.length) throw new ValidationError("One of the ticked clients does not exist.");
    }

    const password = (data.password || "").trim();
    let passwordHash = existing?.passwordHash;
    const passwordChanged = password.length > 0;
    if (passwordChanged) {
      if (password.length < MIN_PASSWORD_LENGTH) {
        throw new ValidationError(`Password must be at least ${MIN_PASSWORD_LENGTH} characters.`);
      }
      passwordHash = await hashPassword(password);
    } else if (!passwordHash) {
      throw new ValidationError(`A password (min ${MIN_PASSWORD_LENGTH} characters) is required for new accounts.`);
    }

    let assignedStation: Station | null = null;
    if (data.role === "DIAGNOSTIC_TECHNICIAN" && data.assignedStation) {
      assignedStation = await assertKnownStation(String(data.assignedStation));
    }
    // Extra desks (0020): only technicians; undefined keeps what is saved.
    let extraStations: string[] | undefined;
    if (data.role !== "DIAGNOSTIC_TECHNICIAN") extraStations = [];
    else if (data.extraStations !== undefined) extraStations = await cleanExtraDesks(data.extraStations, assignedStation);
    if (data.role === "DESK_STAFF") {
      // A desk's own new role (e.g. "Dental Technician"): always pinned to that one desk.
      const desk = data.assignedStation ? await loadDesk(String(data.assignedStation)) : undefined;
      if (!desk || !desk.active || desk.staffMode !== "NEW_ROLE") {
        throw new ValidationError("Choose the desk this person works at (a desk set up with its own new role).");
      }
      assignedStation = desk.code;
    }
    const isActive = data.isActive ?? existing?.isActive ?? true;
    let specialty: string | null = null;
    if (data.role === "SPECIALIST_DOCTOR") {
      specialty = cleanText(data.specialty);
      const { specialties } = await loadSpecialistConfig();
      if (!specialty || !specialties.includes(specialty)) throw new ValidationError("Choose the specialist's specialty.");
      if (!cleanText(data.registrationNumber)) throw new ValidationError("A specialist needs a medical registration number.");
    }
    const clinician = {
      qualification: cleanText(data.qualification),
      registrationNumber: cleanText(data.registrationNumber),
      registrationCouncil: cleanText(data.registrationCouncil),
      specialty,
    };

    // Revoke existing sessions whenever credentials or privileges change.
    const revokeSessions =
      Boolean(existing) &&
      (passwordChanged ||
        existing!.role !== data.role ||
        existing!.isActive !== isActive ||
        existing!.assignedClientId !== assignedClientId);

    if (existing) {
      await db
        .update(users)
        .set({
          name,
          role: data.role,
          passwordHash: passwordHash!,
          assignedClientId,
          printClientIds,
          assignedStation,
          ...(extraStations !== undefined ? { extraStations } : {}),
          isActive,
          ...clinician,
          ...(revokeSessions ? { tokenVersion: sql`${users.tokenVersion} + 1` } : {}),
          ...(passwordChanged ? { failedAttempts: 0, lockedUntil: null } : {}),
        })
        .where(eq(users.id, existing.id));
      forgetCachedUser(existing.id); // role / desk / active / password take effect at once
    } else {
      await db.insert(users).values({
        id: `usr_${nanoid(10)}`,
        name,
        email: cleanEmail,
        role: data.role,
        passwordHash: passwordHash!,
        assignedClientId,
        printClientIds,
        assignedStation,
        extraStations: extraStations ?? [],
        isActive,
        ...clinician,
      });
    }

    await writeAudit(actor, {
      action: existing ? "USER_UPDATED" : "USER_CREATED",
      entityType: "USER",
      entityId: existing?.id || cleanEmail,
      previousState: existing
        ? {
            name: existing.name,
            role: existing.role,
            isActive: existing.isActive,
            assignedClientId: existing.assignedClientId,
            assignedStation: existing.assignedStation,
            qualification: existing.qualification,
            registrationNumber: existing.registrationNumber,
            registrationCouncil: existing.registrationCouncil,
          }
        : null,
      newState: {
        name,
        email: cleanEmail,
        role: data.role,
        isActive,
        assignedClientId,
        printClientIds,
        assignedStation,
        ...clinician,
        passwordChanged,
        sessionsRevoked: revokeSessions,
      },
    });

    revalidatePath("/admin/users");
    return { success: true };
  } catch (err: unknown) {
    return { success: false, error: toActionError(err) };
  }
}

// 2B. Staff Onboarding Documentation
// TODO(Phase 3): move file content to object storage; currently stored as a data URL.
export async function uploadStaffDocument(params: {
  userId: string;
  docType: string;
  fileName: string;
  fileUrl: string;
}) {
  try {
    const actor = await requireUser(ADMIN_ROLES);
    const target = await db.select({ id: users.id }).from(users).where(eq(users.id, params.userId)).limit(1);
    if (target.length === 0) throw new ValidationError("Staff account not found.");

    const id = `sdoc_${nanoid(10)}`;
    await db.insert(staffDocuments).values({
      id,
      userId: params.userId,
      docType: String(params.docType || "DOCUMENT").slice(0, 50),
      fileName: String(params.fileName || "file").slice(0, 200),
      fileUrl: params.fileUrl,
    });
    await writeAudit(actor, {
      action: "STAFF_DOCUMENT_UPLOADED",
      entityType: "USER",
      entityId: params.userId,
      newState: { documentId: id, docType: params.docType, fileName: params.fileName },
    });
    revalidatePath("/admin/users");
    return { success: true };
  } catch (err: unknown) {
    return { success: false, error: toActionError(err) };
  }
}

export async function getStaffDocuments(userId?: string) {
  try {
    await requireUser(ADMIN_ROLES);
    const q = db
      .select({
        id: staffDocuments.id,
        userId: staffDocuments.userId,
        userName: users.name,
        docType: staffDocuments.docType,
        fileName: staffDocuments.fileName,
        uploadedAt: staffDocuments.uploadedAt,
      })
      .from(staffDocuments)
      .innerJoin(users, eq(staffDocuments.userId, users.id))
      .orderBy(desc(staffDocuments.uploadedAt));

    if (userId) return await q.where(eq(staffDocuments.userId, userId));
    return await q;
  } catch {
    return [];
  }
}

// 2C. Camp Staff Attendance & Station Login/Logout
export async function staffClockIn(params: { campId: string; station?: string }) {
  try {
    const user = await requireUser(CAMP_STAFF_ROLES);
    await assertCampAccess(user, params.campId);

    const openShift = await db
      .select({ id: staffAttendance.id })
      .from(staffAttendance)
      .where(
        and(
          eq(staffAttendance.campId, params.campId),
          eq(staffAttendance.userId, user.id),
          isNull(staffAttendance.checkOutTime)
        )
      )
      .limit(1);

    if (openShift.length > 0) {
      return { success: true, alreadyClockedIn: true };
    }

    await db.insert(staffAttendance).values({
      id: `att_${nanoid(10)}`,
      campId: params.campId,
      userId: user.id,
      userName: user.name,
      userRole: user.role,
      station: cleanText(params.station) || user.role,
      checkInTime: new Date(),
      approvalStatus: "PENDING",
    });

    await writeAudit(user, {
      action: "STATION_STAFF_LOGIN",
      entityType: "CAMP",
      entityId: params.campId,
      newState: { station: params.station },
    });

    revalidatePath("/admin/users");
    return { success: true };
  } catch (err: unknown) {
    return { success: false, error: toActionError(err) };
  }
}

export async function staffClockOut(params: { campId: string }) {
  try {
    const user = await requireUser(CAMP_STAFF_ROLES);
    await assertCampAccess(user, params.campId);

    await db
      .update(staffAttendance)
      .set({ checkOutTime: new Date() })
      .where(
        and(
          eq(staffAttendance.campId, params.campId),
          eq(staffAttendance.userId, user.id),
          isNull(staffAttendance.checkOutTime)
        )
      );

    await writeAudit(user, { action: "STATION_STAFF_LOGOUT", entityType: "CAMP", entityId: params.campId });

    revalidatePath("/admin/users");
    return { success: true };
  } catch (err: unknown) {
    return { success: false, error: toActionError(err) };
  }
}

export async function getCampStaffAttendance(campId?: string) {
  try {
    const user = await requireUser(OVERSIGHT_READ_ROLES);
    if (campId) await assertCampAccess(user, campId);

    const q = db
      .select({
        id: staffAttendance.id,
        campId: staffAttendance.campId,
        campName: camps.name,
        userId: staffAttendance.userId,
        userName: staffAttendance.userName,
        userRole: staffAttendance.userRole,
        station: staffAttendance.station,
        checkInTime: staffAttendance.checkInTime,
        checkOutTime: staffAttendance.checkOutTime,
        approvalStatus: staffAttendance.approvalStatus,
        approvedBy: staffAttendance.approvedBy,
        notes: staffAttendance.notes,
      })
      .from(staffAttendance)
      .innerJoin(camps, eq(staffAttendance.campId, camps.id))
      .orderBy(desc(staffAttendance.checkInTime))
      .limit(500);

    if (campId) return await q.where(eq(staffAttendance.campId, campId));
    return await q;
  } catch {
    return [];
  }
}

export async function approveStaffAttendance(params: {
  attendanceId: string;
  status: "APPROVED" | "REJECTED";
  notes?: string;
}) {
  try {
    const actor = await requireUser(COORDINATOR_ROLES);
    if (params.status !== "APPROVED" && params.status !== "REJECTED") throw new ValidationError("Invalid status.");

    const row = (
      await db.select().from(staffAttendance).where(eq(staffAttendance.id, params.attendanceId)).limit(1)
    )[0];
    if (!row) throw new ValidationError("Attendance record not found.");
    await assertCampAccess(actor, row.campId);

    await db
      .update(staffAttendance)
      .set({
        approvalStatus: params.status,
        approvedBy: actor.name,
        approvedAt: new Date(),
        notes: cleanText(params.notes),
      })
      .where(eq(staffAttendance.id, params.attendanceId));

    await writeAudit(actor, {
      action: `STAFF_ATTENDANCE_${params.status}`,
      entityType: "STAFF_ATTENDANCE",
      entityId: row.id,
      previousState: { approvalStatus: row.approvalStatus },
      newState: { approvalStatus: params.status, notes: cleanText(params.notes) },
    });

    revalidatePath("/admin/users");
    return { success: true };
  } catch (err: unknown) {
    return { success: false, error: toActionError(err) };
  }
}

// 2D. Filtered Audit Logs (filtering now happens in SQL, not on the latest 150 rows only)
export async function getFilteredAuditLogs(params: {
  filterType: "ALL" | "STAFF" | "CLIENT" | "EMPLOYEE";
  query?: string;
}) {
  try {
    await requireUser([...ADMIN_ROLES, "AUDITOR"]);
    const q = (params.query || "").trim();
    const like = `%${q.replace(/[%_\\]/g, (m) => `\\${m}`)}%`;

    let where;
    if (q) {
      if (params.filterType === "STAFF") where = or(ilike(auditLogs.userId, like), ilike(auditLogs.userRole, like));
      else if (params.filterType === "CLIENT" || params.filterType === "EMPLOYEE") where = ilike(auditLogs.entityId, like);
      else
        where = or(
          ilike(auditLogs.action, like),
          ilike(auditLogs.entityId, like),
          ilike(auditLogs.userId, like),
          ilike(auditLogs.entityType, like)
        );
    } else if (params.filterType === "CLIENT") {
      where = inArray(auditLogs.entityType, ["CAMP", "CLIENT"]);
    } else if (params.filterType === "EMPLOYEE") {
      where = eq(auditLogs.entityType, "EMPLOYEE");
    }

    const base = db.select().from(auditLogs);
    return await (where ? base.where(where) : base).orderBy(desc(auditLogs.timestamp)).limit(300);
  } catch {
    return [];
  }
}

// 3. System Settings
export async function getSystemSetting(key: string) {
  try {
    await requireUser();
    const res = await db.select().from(systemSettings).where(eq(systemSettings.key, key)).limit(1);
    return res[0]?.value || null;
  } catch {
    return null;
  }
}

export async function saveSystemSetting(key: string, value: Record<string, unknown>) {
  try {
    const actor = await requireUser(ADMIN_ROLES);
    const cleanKey = String(key || "").trim();
    if (!/^[a-z0-9_.-]{1,64}$/i.test(cleanKey)) throw new ValidationError("Invalid setting key.");

    const previous = (await db.select().from(systemSettings).where(eq(systemSettings.key, cleanKey)).limit(1))[0];
    await db
      .insert(systemSettings)
      .values({ key: cleanKey, value, updatedAt: new Date() })
      .onConflictDoUpdate({
        target: systemSettings.key,
        set: { value, updatedAt: new Date() },
      });

    await writeAudit(actor, {
      action: "SYSTEM_SETTING_SAVED",
      entityType: "SYSTEM_SETTING",
      entityId: cleanKey,
      previousState: previous?.value ?? null,
      newState: value,
    });

    revalidatePath("/admin/settings");
    return { success: true };
  } catch (err: unknown) {
    return { success: false, error: toActionError(err) };
  }
}

// 4. Camp Monitor Metrics
export async function getCampMonitorMetrics(
  selectedClientId: string = "all",
  selectedCampId: string = "all"
) {
  try {
    const user = await requireUser(OVERSIGHT_READ_ROLES);
    if (selectedCampId !== "all") await assertCampAccess(user, selectedCampId);
    // Recycle bin: erase what has been deleted for 30 days (quick when there is nothing to erase).
    if (user.role === "SUPER_ADMIN") await purgeExpired().catch(() => undefined);

    const [allClients, allCamps] = await Promise.all([
      db
        .select({ id: clients.id, name: clients.name, code: clients.code })
        .from(clients)
        .where(and(eq(clients.isActive, true), isNull(clients.deletedAt))),
      db
        .select({ id: camps.id, name: camps.name, clientId: camps.clientId, packageId: camps.packageId })
        .from(camps)
        .where(notInArray(camps.status, HIDDEN_CAMP_STATUSES)), // recycle bin + archived demo camps left out
    ]);
    const visibleCampIds = new Set(allCamps.map((c) => c.id));

    let targetClientId: string | null = selectedClientId !== "all" ? selectedClientId : null;
    const targetCampId: string | null = selectedCampId !== "all" ? selectedCampId : null;

    if (targetCampId) {
      const matchedCamp = allCamps.find((c) => c.id === targetCampId);
      if (matchedCamp) targetClientId = matchedCamp.clientId;
    }

    let activeServiceCodes: string[] = [];
    const isSpecificScope = Boolean(targetCampId || targetClientId);

    if (targetCampId) {
      // This camp's frozen package (Phase 2).
      activeServiceCodes = (await getCampServiceConfig(targetCampId)).serviceIds;
    } else if (targetClientId) {
      const pkg = await db
        .select({ activeServiceIds: clientPackages.activeServiceIds })
        .from(clientPackages)
        .where(eq(clientPackages.clientId, targetClientId))
        .limit(1);
      activeServiceCodes = pkg[0]?.activeServiceIds || [];
    }

    // TODO(Phase 7): derive "contracted" from service.station rather than keyword-matching ids.
    const isStationContracted = (stationKeyword: string) => {
      if (!isSpecificScope) return true;
      return activeServiceCodes.some((code) =>
        code.toLowerCase().includes(stationKeyword.toLowerCase())
      );
    };

    const empSelect = {
      id: employees.id,
      clientId: employees.clientId,
      campId: employees.campId,
      checkInStatus: employees.checkInStatus,
      nurseRecordedAt: employees.nurseRecordedAt,
    };

    const rawEmps = targetCampId
      ? await db.select(empSelect).from(employees).where(eq(employees.campId, targetCampId))
      : targetClientId
      ? await db.select(empSelect).from(employees).where(eq(employees.clientId, targetClientId))
      : await db.select(empSelect).from(employees);
    // People of deleted / archived camps never count on the dashboard.
    const allEmps = rawEmps.filter((e) => e.campId !== null && visibleCampIds.has(e.campId));

    const totalRoster = allEmps.length;
    const preRegistered = allEmps.filter((e) => e.checkInStatus === "PRE_REGISTERED").length;
    const checkedIn = allEmps.filter((e) => e.checkInStatus === "CHECKED_IN").length;
    const nurseDone = allEmps.filter((e) => Boolean(e.nurseRecordedAt)).length;
    const employeeIds = allEmps.map((e) => e.id);

    const scopedDiagnostics =
      employeeIds.length === 0
        ? []
        : targetCampId
        ? await db
            .select({ employeeId: diagnosticRecords.employeeId, station: diagnosticRecords.station })
            .from(diagnosticRecords)
            .where(eq(diagnosticRecords.campId, targetCampId))
        : await db
            .select({ employeeId: diagnosticRecords.employeeId, station: diagnosticRecords.station })
            .from(diagnosticRecords)
            .where(inArray(diagnosticRecords.employeeId, employeeIds));

    const scopedChecklists =
      employeeIds.length === 0
        ? []
        : targetCampId
        ? await db
            .select({
              employeeId: stationChecklist.employeeId,
              station: stationChecklist.station,
              arrivalStatus: stationChecklist.arrivalStatus,
            })
            .from(stationChecklist)
            .where(eq(stationChecklist.campId, targetCampId))
        : await db
            .select({
              employeeId: stationChecklist.employeeId,
              station: stationChecklist.station,
              arrivalStatus: stationChecklist.arrivalStatus,
            })
            .from(stationChecklist)
            .where(inArray(stationChecklist.employeeId, employeeIds));

    const scopedReviews =
      employeeIds.length === 0
        ? []
        : targetCampId
        ? await db
            .select({ employeeId: doctorReviews.employeeId, isSigned: doctorReviews.isSigned })
            .from(doctorReviews)
            .where(eq(doctorReviews.campId, targetCampId))
        : await db
            .select({ employeeId: doctorReviews.employeeId, isSigned: doctorReviews.isSigned })
            .from(doctorReviews)
            .where(inArray(doctorReviews.employeeId, employeeIds));

    const completed = scopedReviews.filter((r) => r.isSigned).length;
    const finalReview = scopedReviews.filter((r) => !r.isSigned).length;

    const phlebDoneSet = new Set(
      scopedChecklists
        .filter((c) => c.station === "PHLEBOTOMY" && c.arrivalStatus === "COMPLETED")
        .map((c) => c.employeeId)
    );
    const labDoneSet = new Set(
      scopedDiagnostics.filter((d) => d.station === "PATHOLOGY_LAB").map((d) => d.employeeId)
    );
    const fieldDocDoneSet = new Set(
      scopedChecklists
        .filter((c) => c.station === "FIELD_DOCTOR_EXAM" && c.arrivalStatus === "COMPLETED")
        .map((c) => c.employeeId)
    );

    // Phase 1 fix: counts come from real checklist rows instead of derived guesses
    // (previously "arrived" = checkedIn - done and "pending" = preRegistered).
    const getStationCounts = (stationName: string, serviceKeyword: string) => {
      const contracted = isStationContracted(serviceKeyword);
      if (!contracted) {
        return { isContracted: false, pending: "N/A", arrived: "N/A", done: "N/A" };
      }
      const rows = scopedChecklists.filter((c) => c.station === stationName);
      const doneIds = new Set([
        ...rows.filter((c) => c.arrivalStatus === "COMPLETED").map((c) => c.employeeId),
        ...scopedDiagnostics.filter((d) => d.station === stationName).map((d) => d.employeeId),
      ]);
      const arrivedIds = new Set(
        rows.filter((c) => c.arrivalStatus === "ARRIVED" && !doneIds.has(c.employeeId)).map((c) => c.employeeId)
      );
      const pendingIds = new Set(
        rows
          .filter((c) => c.arrivalStatus === "PENDING" && !doneIds.has(c.employeeId) && !arrivedIds.has(c.employeeId))
          .map((c) => c.employeeId)
      );
      return { isContracted: true, pending: pendingIds.size, arrived: arrivedIds.size, done: doneIds.size };
    };

    return {
      clients: allClients,
      camps: allCamps,
      pipeline: {
        totalClients: targetClientId ? 1 : allClients.length,
        totalRoster,
        preRegistered,
        receptionDone: checkedIn,
        nurseDone,
        phleboDone: phlebDoneSet.size,
        doctorDone: fieldDocDoneSet.size,
        labDone: labDoneSet.size,
        phlebotomyQueue: Math.max(0, checkedIn - phlebDoneSet.size),
        doctorQueue: Math.max(0, checkedIn - completed),
        finalReview,
        completed,
      },
      diagnostics: {
        xray: getStationCounts("CHEST_XRAY", "xray"),
        ecg: getStationCounts("ECG", "ecg"),
        pft: getStationCounts("SPIROMETRY_PFT", "spiro"),
        audiometry: getStationCounts("AUDIOMETRY", "audio"),
      },
    };
  } catch (err: unknown) {
    console.error("Error fetching monitor metrics:", err);
    return null;
  }
}
