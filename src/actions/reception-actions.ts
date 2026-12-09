// src/actions/reception-actions.ts
"use server";

import { loadCms } from "@/lib/cms-store";
import { matchShift, stationName } from "@/lib/cms";
import { db, withTransaction } from "@/db";
import { employees, camps, clients, agencies, services, stationChecklist, persons, clientEmployees } from "@/db/schema";
import { eq, and, sql, ne, or, ilike } from "drizzle-orm";
import { getCampServiceConfig, resolveServices } from "@/lib/camp-config";
import { stationsForServiceStations } from "@/lib/station-routing";
import { checkedInAtOtherSite, markAttendedOtherSite, overlappingSiteCampIds, resolveIdentity } from "@/lib/visits";
import { revalidatePath } from "next/cache";
import { nanoid } from "nanoid";
import { assertCampAccess, requireUser, assertCampWritable } from "@/lib/authz";
import { writeAudit } from "@/lib/audit";
import { generateNextUhid } from "@/lib/uhid";
import { COORDINATOR_ROLES, DOCTOR_ROLES, RECEPTION_ROLES, checkInEditDecision } from "@/lib/policy";
import { parseValidityMonths } from "@/lib/validity";
import { everyoneTests } from "@/lib/visit-tests";
import { loadDesksConfig } from "@/lib/desk-store";
import { findDesk } from "@/lib/desks";
import { effectiveSlipSettings, normalizeSlipSettings, slipDesks, slipTests } from "@/lib/checkin-slip";
import { similarAgencies } from "@/lib/agency-match";
import {
  CLINICAL_RANGES,
  ValidationError,
  calculateBmi,
  cleanText,
  optionalNumber,
  requireText,
  toActionError,
} from "@/lib/action-errors";

const RECEPTION_LIST_ROLES = [...RECEPTION_ROLES, ...DOCTOR_ROLES, "AUDITOR" as const];

// 1. Get employees strictly for the selected camp WITH Agency Name
/**
 * Reception list. With `opts` (the Reception screen): only the chosen tab, matching the search,
 * at most `limit` people (big camps: the screen asks the server instead of downloading everyone).
 * Without `opts`: the whole camp (other callers).
 */
export async function getCampReceptionList(campId: string, opts?: { tab?: "pending" | "checked_in"; search?: string; limit?: number }) {
  try {
    const user = await requireUser(RECEPTION_LIST_ROLES);
    await assertCampAccess(user, campId);
    const filters = [eq(employees.campId, campId)];
    if (opts?.tab === "checked_in") filters.push(eq(employees.checkInStatus, "CHECKED_IN"));
    if (opts?.tab === "pending") filters.push(ne(employees.checkInStatus, "CHECKED_IN"));
    const term = String(opts?.search ?? "").trim();
    if (term) {
      const like = `%${term.replace(/[%_\\]/g, (m) => "\\" + m)}%`;
      filters.push(or(ilike(employees.fullName, like), ilike(employees.empCode, like), ilike(employees.uhid, like), ilike(agencies.name, like))!);
    }
    const base = db
      .select({
        id: employees.id,
        uhid: employees.uhid,
        empCode: employees.empCode,
        fullName: employees.fullName,
        age: employees.age,
        gender: employees.gender,
        department: employees.department,
        designation: employees.designation,
        phone: employees.phone,
        bloodGroup: employees.bloodGroup,
        heightCm: employees.heightCm,
        weightKg: employees.weightKg,
        bmi: employees.bmi,
        hazardProfile: employees.hazardProfile,
        assignedServiceIds: employees.assignedServiceIds,
        plannedServiceIds: employees.plannedServiceIds,
        validityMonths: employees.validityMonths,
        dutyShift: employees.dutyShift,
        specialContainerRequired: employees.specialContainerRequired,
        specialContainerName: employees.specialContainerName,
        checkInStatus: employees.checkInStatus,
        checkedInAt: employees.checkedInAt,
        checkedInByName: employees.checkedInByName,
        detailsEditedAt: employees.detailsEditedAt,
        detailsEditedByName: employees.detailsEditedByName,
        // Multi-site camps: the other site where this person was checked in (for "Attended at …").
        attendedAtCampName: sql<string | null>`(select c.name from employees e2 join camps c on c.id = e2.camp_id where e2.person_id = ${employees.personId} and e2.check_in_status = 'CHECKED_IN' and e2.camp_id <> ${employees.campId} order by e2.checked_in_at desc limit 1)`,
        agencyId: employees.agencyId,
        agencyName: agencies.name,
      })
      .from(employees)
      .leftJoin(agencies, eq(employees.agencyId, agencies.id))
      .where(and(...filters))
      .orderBy(employees.fullName);
    return opts ? await base.limit(Math.min(Math.max(opts.limit ?? 100, 1), 500)) : await base;
  } catch (err: unknown) {
    console.error("Error fetching camp reception list:", err);
    return [];
  }
}

/** Tab counts for the Reception screen (one small query instead of the whole list). */
export async function getCampReceptionCounts(campId: string) {
  try {
    const user = await requireUser(RECEPTION_LIST_ROLES);
    await assertCampAccess(user, campId);
    const r = (
      await db
        .select({
          total: sql<number>`count(*)::int`,
          preRegistered: sql<number>`count(*) filter (where ${employees.checkInStatus} = 'PRE_REGISTERED')::int`,
          otherSite: sql<number>`count(*) filter (where ${employees.checkInStatus} = 'ATTENDED_OTHER_SITE')::int`,
          checkedIn: sql<number>`count(*) filter (where ${employees.checkInStatus} = 'CHECKED_IN')::int`,
        })
        .from(employees)
        .where(eq(employees.campId, campId))
    )[0];
    return r ?? { total: 0, preRegistered: 0, otherSite: 0, checkedIn: 0 };
  } catch {
    return { total: 0, preRegistered: 0, otherSite: 0, checkedIn: 0 };
  }
}

// 2. Fetch camp's contracted package services & client agencies for Special Assign Desk / Walk-In
export async function getCampPackageAndAgencies(campId: string) {
  try {
    const user = await requireUser([...RECEPTION_ROLES, ...COORDINATOR_ROLES]);
    await assertCampAccess(user, campId);
    const campRows = await db
      .select({ id: camps.id, clientId: camps.clientId, snap: camps.configSnapshot })
      .from(camps)
      .where(eq(camps.id, campId))
      .limit(1);

    if (campRows.length === 0) {
      return { agencies: [], packageServiceIds: [], allServices: [] };
    }

    const { clientId } = campRows[0];

    // Package = this camp's frozen snapshot (Phase 2); the live catalogue is offered for extras.
    const [clientAgencies, campConfig, allActiveServices, clientRow, cms] = await Promise.all([
      db.select().from(agencies).where(eq(agencies.clientId, clientId)),
      getCampServiceConfig(campId),
      db.select().from(services).where(eq(services.isActive, true)),
      db.select({ shiftMonitoring: clients.shiftMonitoring }).from(clients).where(eq(clients.id, clientId)).limit(1),
      loadCms(),
    ]);

    // 0026: the default ticks at check-in / walk-in = the tests for everyone; "selected only" tests are offered
    // (marked) but ticked only for people the client planned them for.
    const packageServiceIds = everyoneTests(campConfig.serviceIds, campConfig.optionalServiceIds);

    return {
      agencies: clientAgencies,
      packageServiceIds,
      contractedServiceIds: campConfig.serviceIds,
      optionalServiceIds: campConfig.optionalServiceIds,
      // owner 09-12-2026: extra tests Super Admin pre-approved for camp day (Coordinator may tick them)
      extraTestIds: campRows[0].snap?.campPowers?.extraTests ?? [],
      allServices: allActiveServices,
      // 0027: shift-wise monitoring for this client → reception must pick the duty shift.
      shiftMonitoring: Boolean(clientRow[0]?.shiftMonitoring),
      dutyShifts: cms.dutyShifts.map((x) => x.name),
    };
  } catch (err: unknown) {
    console.error("Error fetching camp package & agencies:", err);
    return { agencies: [], packageServiceIds: [], allServices: [] };
  }
}

// 3. On-Site Walk-In Registration + Immediate Check-In & Station Assignment
export async function registerWalkInEmployeeAndCheckIn(input: {
  campId: string;
  fullName: string;
  empCode?: string;
  age?: number | string | null;
  gender?: string | null;
  department?: string;
  designation?: string;
  phone?: string;
  agencyId?: string;
  heightCm: string;
  weightKg: string;
  assignedServiceIds: string[];
  specialContainerRequired?: boolean;
  specialContainerName?: string;
  /** Set after reception confirms the warning "already checked in at another site". */
  confirmOtherSite?: boolean;
  /** 0027: duty shift (required when the client has shift-wise monitoring). */
  dutyShift?: string | null;
}) {
  try {
    const actor = await requireUser(RECEPTION_ROLES);
    const camp = await assertCampAccess(actor, input.campId);
    const dutyShift = input.dutyShift ? matchShift(await loadCms(), input.dutyShift) : null;
    if (input.dutyShift && !dutyShift) throw new ValidationError("Choose a duty shift from the list.");
    const shiftOn = (await db.select({ on: clients.shiftMonitoring }).from(clients).where(eq(clients.id, camp.clientId)).limit(1))[0]?.on;
    if (shiftOn && !dutyShift) throw new ValidationError("Choose the duty shift (this client has shift-wise monitoring).");
    // Zero-internet camp: camp-day work happens on the camp server while the camp is linked.
    await assertCampWritable(camp);
    const clientId = camp.clientId;

    const fullName = requireText(input.fullName, "Full name");
    const ageRaw = optionalNumber(input.age ?? null, "Age", CLINICAL_RANGES.age);
    const age = ageRaw === null ? null : Number(ageRaw);
    const gender = cleanText(input.gender)?.toUpperCase() || null;
    const heightCm = optionalNumber(input.heightCm, "Height (cm)", CLINICAL_RANGES.heightCm);
    const weightKg = optionalNumber(input.weightKg, "Weight (kg)", CLINICAL_RANGES.weightKg);
    const bmi = calculateBmi(heightCm, weightKg);

    const { loadTakeovers, mapTakeovers } = await import("@/lib/desk-takeover");
    const serviceIds = mapTakeovers(Array.isArray(input.assignedServiceIds) ? input.assignedServiceIds : [], await loadTakeovers());
    const specialName = cleanText(input.specialContainerName);
    if (input.specialContainerRequired && !specialName) {
      throw new ValidationError("Enter the special container / tube name.");
    }

    if (input.agencyId) {
      const agency = await db
        .select({ id: agencies.id })
        .from(agencies)
        .where(and(eq(agencies.id, input.agencyId), eq(agencies.clientId, clientId)))
        .limit(1);
      if (agency.length === 0) throw new ValidationError("Selected agency does not belong to this client.");
    }

    const empId = `emp_${nanoid(10)}`;
    const finalEmpCode = cleanText(input.empCode)?.toUpperCase() || `WALKIN-${nanoid(5).toUpperCase()}`;
    // Desks that actually perform each service (owner decision 25-11-2026).
    const stations = stationsForServiceStations((await resolveServices(input.campId, serviceIds)).map((s) => s.station));

    // Multi-site camps: warn if this (returning) employee already checked in at another site.
    const otherSiteCampIds = await overlappingSiteCampIds(input.campId);
    if (cleanText(input.empCode) && otherSiteCampIds.length && !input.confirmOtherSite) {
      const known = (
        await db
          .select({ personId: clientEmployees.personId })
          .from(clientEmployees)
          .where(and(eq(clientEmployees.clientId, clientId), eq(clientEmployees.empCode, finalEmpCode)))
          .limit(1)
      )[0];
      const elsewhere = known ? await checkedInAtOtherSite(known.personId, otherSiteCampIds) : null;
      if (elsewhere) {
        return {
          success: false,
          needsConfirmation: true,
          error: `This employee is already checked in at "${elsewhere.campName}" (another site of the same company). Register here as well?`,
        };
      }
    }

    // Pre-issue a UHID outside the transaction (sequence gaps are harmless); used only if the
    // person does not already have one.
    const freshUhid = await generateNextUhid();

    // Person + employment + visit + checklist commit together, or not at all.
    const result = await withTransaction(async (tx) => {
      // Owner rule: one Emp Code = one person per client; a returning employee keeps their UHID.
      const identity = await resolveIdentity(tx, {
        clientId,
        campId: input.campId,
        empCode: finalEmpCode,
        fullName,
        gender,
        phone: cleanText(input.phone),
        agencyId: input.agencyId || null,
        department: cleanText(input.department),
        designation: cleanText(input.designation),
      });
      const uhid = identity.personUhid ?? freshUhid;
      if (!identity.personUhid) {
        await tx.update(persons).set({ uhid, updatedAt: new Date() }).where(eq(persons.id, identity.personId));
      }

      // Missing data stays NULL — never invented.
      await tx.insert(employees).values({
        id: empId,
        uhid,
        personId: identity.personId,
        clientEmployeeId: identity.clientEmployeeId,
        clientId,
        agencyId: input.agencyId || null,
        campId: input.campId,
        empCode: finalEmpCode,
        fullName,
        gender,
        age,
        department: cleanText(input.department),
        designation: cleanText(input.designation),
        phone: cleanText(input.phone),
        barcode: uhid,
        heightCm,
        weightKg,
        bmi,
        assignedServiceIds: serviceIds,
        // 0026: a walk-in's ticked tests are what the client sent them for (planned, not extras).
        plannedServiceIds: serviceIds,
        dutyShift,
        specialContainerRequired: Boolean(input.specialContainerRequired),
        specialContainerName: input.specialContainerRequired ? specialName : null,
        checkInStatus: "CHECKED_IN",
        checkedInAt: new Date(),
      });

      if (stations.length > 0) {
        await tx.insert(stationChecklist).values(
          stations.map((station) => ({
            id: `chk_${nanoid(10)}`,
            employeeId: empId,
            campId: input.campId,
            station,
            // Reception's part of Vitals & Anthropometry is done when height AND weight are recorded.
            ...(station === "VITALS_ANTHROPOMETRY" && heightCm && weightKg
              ? { status: "COMPLETED", arrivalStatus: "COMPLETED" as const, completedAt: new Date(), completedBy: actor.name }
              : { status: "PENDING", arrivalStatus: "PENDING" as const }),
            isLocked: false,
          }))
        );
      }
      // Pre-registrations at the company's other overlapping sites → "Attended at other site".
      await markAttendedOtherSite(tx, identity.personId, otherSiteCampIds);
      return { uhid, returning: identity.returning };
    });

    await writeAudit(actor, {
      action: "WALK_IN_REGISTERED",
      entityType: "EMPLOYEE",
      entityId: empId,
      newState: {
        campId: input.campId,
        uhid: result.uhid,
        returningPerson: result.returning,
        empCode: finalEmpCode,
        fullName,
        age,
        gender,
        heightCm,
        weightKg,
        bmi,
        serviceIds,
      },
    });

    revalidatePath("/reception");
    revalidatePath("/admin");
    return {
      success: true,
      employeeId: empId,
      uhid: result.uhid,
      bmi,
      empCode: finalEmpCode,
      returningPerson: result.returning,
    };
  } catch (error: unknown) {
    return { success: false, error: toActionError(error) };
  }
}

// NOTE (Phase 1): unused `checkInEmployee` (hardcoded service→station map) was removed.
// Reception check-in is `receptionCheckIn` in clinical-actions.ts.

/**
 * "Edit details" after check-in (owner decision 30-11-2026): Reception within 15 minutes of check-in,
 * Camp Coordinator until the camp is completed, Super Admin always. The UHID and the person's tests are
 * never changed here. Every edit keeps the old and new values, who, when and why (audit log).
 */
export async function editCheckedInDetails(input: {
  employeeId: string;
  campId: string;
  fullName: string;
  age?: number | string | null;
  gender?: string | null;
  phone?: string | null;
  heightCm?: string | null;
  weightKg?: string | null;
  specialContainerRequired?: boolean;
  specialContainerName?: string | null;
  validityMonths?: number | string | null;
  reason: string;
}) {
  try {
    const actor = await requireUser(RECEPTION_ROLES);
    // Zero-internet camp: camp-day work happens on the camp server while the camp is linked.
    await assertCampWritable(await assertCampAccess(actor, input.campId));
    const reason = requireText(input.reason, "Reason for the change");
    const fullName = requireText(input.fullName, "Full name");
    const ageRaw = optionalNumber(input.age ?? null, "Age", CLINICAL_RANGES.age);
    const age = ageRaw === null ? null : Number(ageRaw);
    const gender = cleanText(input.gender)?.toUpperCase() || null;
    if (gender && !["MALE", "FEMALE", "OTHER"].includes(gender)) throw new ValidationError("Choose Male, Female or Other.");
    const phone = cleanText(input.phone) || null;
    const heightCm = optionalNumber(input.heightCm ?? null, "Height (cm)", CLINICAL_RANGES.heightCm);
    const weightKg = optionalNumber(input.weightKg ?? null, "Weight (kg)", CLINICAL_RANGES.weightKg);
    const bmi = calculateBmi(heightCm, weightKg);
    const specialName = cleanText(input.specialContainerName);
    if (input.specialContainerRequired && !specialName) throw new ValidationError("Enter the special container / tube name.");
    let validityMonths: number | null;
    try {
      validityMonths = parseValidityMonths(input.validityMonths ?? "");
    } catch (e) {
      throw new ValidationError(e instanceof Error ? e.message : "Invalid validity.");
    }

    const before = (
      await db
        .select({
          fullName: employees.fullName,
          age: employees.age,
          gender: employees.gender,
          phone: employees.phone,
          heightCm: employees.heightCm,
          weightKg: employees.weightKg,
          bmi: employees.bmi,
          specialContainerRequired: employees.specialContainerRequired,
          specialContainerName: employees.specialContainerName,
          specialContainerCollected: employees.specialContainerCollected,
          validityMonths: employees.validityMonths,
          checkInStatus: employees.checkInStatus,
          checkedInAt: employees.checkedInAt,
          campCompletedAt: camps.completedAt,
        })
        .from(employees)
        .innerJoin(camps, eq(camps.id, employees.campId))
        .where(and(eq(employees.id, input.employeeId), eq(employees.campId, input.campId)))
        .limit(1)
    )[0];
    if (!before) throw new ValidationError("Employee not found in this camp.");
    if (before.checkInStatus !== "CHECKED_IN") throw new ValidationError("This person is not checked in yet. Use Check-in.");
    const rule = checkInEditDecision(actor.role, before.checkedInAt, before.campCompletedAt);
    if (!rule.ok) throw new ValidationError(rule.reason);
    if (!input.specialContainerRequired && before.specialContainerCollected) {
      throw new ValidationError("The special container is already collected at Phlebotomy, so it cannot be removed here.");
    }

    const after = {
      fullName,
      age,
      gender,
      phone,
      heightCm,
      weightKg,
      bmi,
      specialContainerRequired: Boolean(input.specialContainerRequired),
      specialContainerName: input.specialContainerRequired ? specialName : null,
      validityMonths,
    };
    const changed = (Object.keys(after) as (keyof typeof after)[]).filter((k) => String(after[k] ?? "") !== String(before[k] ?? ""));
    if (!changed.length) return { success: true, changed: [] as string[] };

    const now = new Date();
    await withTransaction(async (tx) => {
      await tx
        .update(employees)
        .set({ ...after, detailsEditedAt: now, detailsEditedByName: actor.name })
        .where(eq(employees.id, input.employeeId));
      // Reception's Vitals part is done only while height AND weight are recorded.
      await tx
        .update(stationChecklist)
        .set(
          heightCm && weightKg
            ? { arrivalStatus: "COMPLETED", status: "COMPLETED", completedAt: now, completedBy: actor.name }
            : { arrivalStatus: "PENDING", status: "PENDING", completedAt: null, completedBy: null }
        )
        .where(
          and(
            eq(stationChecklist.employeeId, input.employeeId),
            eq(stationChecklist.campId, input.campId),
            eq(stationChecklist.station, "VITALS_ANTHROPOMETRY")
          )
        );
    });

    const pick = (o: Record<string, unknown>) => Object.fromEntries(changed.map((k) => [k, o[k] ?? null]));
    await writeAudit(actor, {
      action: "RECEPTION_DETAILS_EDITED",
      entityType: "EMPLOYEE",
      entityId: input.employeeId,
      previousState: pick(before),
      newState: { ...pick(after), reason },
    });
    revalidatePath("/reception");
    return { success: true, changed };
  } catch (err: unknown) {
    return { success: false, error: toActionError(err, "Could not save the changes.") };
  }
}

/**
 * Reception adds an agency / contractor (owner 07-12-2026). The same name (ignoring spelling like "Pvt Ltd",
 * "Engg." or capitals) is never added twice: the existing one is returned. A similar name needs `confirmNew`.
 */
export async function addAgencyAtReception(input: { campId: string; name: string; confirmNew?: boolean }) {
  try {
    const actor = await requireUser(RECEPTION_ROLES);
    const camp = await assertCampAccess(actor, input.campId);
    await assertCampWritable(camp);
    const name = requireText(input.name, "Agency / contractor name").replace(/\s+/g, " ").slice(0, 120);
    const list = await db.select({ id: agencies.id, name: agencies.name }).from(agencies).where(eq(agencies.clientId, camp.clientId));
    const { exact, similar } = similarAgencies(name, list);
    if (exact) return { success: true as const, agency: exact, existed: true as const };
    if (similar.length && !input.confirmNew) {
      return { success: false as const, similar: similar.slice(0, 5), error: `Already present with a similar name: ${similar.slice(0, 5).map((a) => a.name).join(", ")}. Use one of them, or add "${name}" as a new agency.` };
    }
    const taken = new Set(list.map((a) => a.name.trim().toLowerCase()));
    if (taken.has(name.toLowerCase())) throw new ValidationError("This agency already exists.");
    const agency = { id: `agn_${nanoid(10)}`, clientId: camp.clientId, name, code: name.toUpperCase().replace(/[^A-Z0-9]/g, "-").slice(0, 60) };
    await db.insert(agencies).values(agency);
    await writeAudit(actor, { action: "AGENCY_ADDED_AT_RECEPTION", entityType: "AGENCY", entityId: agency.id, newState: { name, campId: input.campId, similarShown: similar.map((a) => a.name) } });
    return { success: true as const, agency: { id: agency.id, name }, existed: false as const };
  } catch (err: unknown) {
    return { success: false as const, error: toActionError(err, "Could not add the agency.") };
  }
}

/**
 * Reception check-in slip (owner 07-12-2026): one checked-in person – who, the desks to visit (their own tests),
 * the phlebotomy tests and the client's slip settings. Printed on a thermal printer by the Reception screen.
 */
export async function getCheckInSlip(employeeId: string, campId: string) {
  try {
    const user = await requireUser(RECEPTION_LIST_ROLES);
    await assertCampAccess(user, campId);
    const e = (
      await db
        .select({
          uhid: employees.uhid,
          empCode: employees.empCode,
          fullName: employees.fullName,
          gender: employees.gender,
          age: employees.age,
          department: employees.department,
          heightCm: employees.heightCm,
          weightKg: employees.weightKg,
          bmi: employees.bmi,
          checkInStatus: employees.checkInStatus,
          checkedInAt: employees.checkedInAt,
          assignedServiceIds: employees.assignedServiceIds,
          agencyName: agencies.name,
          clientName: clients.name,
          hideClientName: clients.hideClientNameOnReports,
          hideAgencyName: clients.hideAgencyNameOnReports,
          slipSettings: clients.slipSettings,
          campSnap: camps.configSnapshot,
          campName: camps.name,
        })
        .from(employees)
        .innerJoin(camps, eq(camps.id, employees.campId))
        .innerJoin(clients, eq(clients.id, employees.clientId))
        .leftJoin(agencies, eq(agencies.id, employees.agencyId))
        .where(and(eq(employees.id, employeeId), eq(employees.campId, campId)))
        .limit(1)
    )[0];
    if (!e) throw new ValidationError("Person not found in this camp.");
    if (e.checkInStatus !== "CHECKED_IN") throw new ValidationError("The slip is printed after check-in.");
    const [rows, cms, desks, tests] = await Promise.all([
      db
        .select({ station: stationChecklist.station, arrivalStatus: stationChecklist.arrivalStatus })
        .from(stationChecklist)
        .where(and(eq(stationChecklist.employeeId, employeeId), eq(stationChecklist.campId, campId))),
      loadCms(),
      loadDesksConfig(),
      resolveServices(campId, e.assignedServiceIds ?? []),
    ]);
    return {
      success: true as const,
      settings: effectiveSlipSettings(normalizeSlipSettings(e.slipSettings), e.campSnap?.slipMode),
      slip: {
        uhid: e.uhid,
        empCode: e.empCode,
        fullName: e.fullName,
        gender: e.gender,
        age: e.age,
        department: e.department,
        heightCm: e.heightCm,
        weightKg: e.weightKg,
        bmi: e.bmi,
        company: e.hideClientName ? null : e.clientName,
        agency: e.hideAgencyName ? null : e.agencyName,
        campName: e.campName,
        checkedInAt: e.checkedInAt ? e.checkedInAt.toISOString() : null,
        desks: slipDesks(
          rows.map((r) => ({ station: String(r.station), arrivalStatus: String(r.arrivalStatus) })),
          (st) => findDesk(desks, st)?.name ?? stationName(cms, st),
          (st) => findDesk(desks, st)?.timing ?? null
        ),
        tests: slipTests(tests.map((t) => ({ name: t.name, station: t.station, subCategory: t.subCategory }))),
      },
    };
  } catch (err: unknown) {
    return { success: false as const, error: toActionError(err, "Could not load the slip.") };
  }
}
