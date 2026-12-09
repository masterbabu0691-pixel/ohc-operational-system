// src/actions/clinical-actions.ts
"use server";

import { loadCms } from "@/lib/cms-store";
import { matchShift } from "@/lib/cms";
import { loadSamplesConfig, neededSamplesFor } from "@/lib/sample-store";
import { phleboComplete } from "@/lib/samples";
import { checkKitBarcode, kitMain } from "@/lib/kit-barcode";
import { assertKnownStation } from "@/lib/desk-store";
import { db, withTransaction } from "@/db";
import { employees, camps, clients, agencies, persons, services, stationChecklist, fieldDoctorExams, doctorReviews, phlebotomyHandovers, correctionRequests, stationTypeEnum, systemSettings, users, visitTestChanges } from "@/db/schema";
import { eq, and, desc, inArray, sql, or, ilike } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { cleanTemplateFields } from "@/lib/templates";
import { indiaDate, parseValidityMonths, validTill } from "@/lib/validity";
import { nanoid } from "nanoid";
import {
  assertCampAccess,
  assertEmployeeInCamp,
  assertEmployeesInCamp,
  clinicianDisplayName,
  requireStationArrival,
  requireStationRead,
  requireStationWrite,
  requireUser,
  AuthError, assertCampWritable } from "@/lib/authz";
import { writeAudit } from "@/lib/audit";
import { generateNextUhid } from "@/lib/uhid";
import { getCampServiceConfig, resolveServices } from "@/lib/camp-config";
import { pendingReportStations } from "@/lib/diagnostic-files";
import { pendingSpecialistStations } from "@/lib/specialist-signoff";
import { stationLabeller } from "@/lib/specialist-config";
import { stationsForServiceStations } from "@/lib/station-routing";
import {
  PAST_HISTORY_NONE,
  DEFAULT_COMORBIDITIES,
  DEFAULT_PAST_HISTORY_ITEMS,
  LIST_SETTING_KEYS,
  comorbiditySummary,
  pastHistorySummary,
  type ComorbidityEntry,
  type PastHistoryEntry,
} from "@/lib/clinical-lists";
import { checkedInAtOtherSite, markAttendedOtherSite, overlappingSiteCampIds } from "@/lib/visits";
import { plannedTests, testChanges, visitTests } from "@/lib/visit-tests";
import { applyVisitTestChange } from "@/lib/visit-test-change";
import {
  SIGNED_REPORT_LOCKED_MESSAGE,
  isSignedReportReopenedSince,
  recordSignedReportReopened,
} from "@/lib/signed-records";
import {
  SIGNED_STATIONS,
  UNLOCK_APPROVER_ROLES,
  canApproveUnlock,
  checkInEditDecision,
  hasRole,
  COORDINATOR_ROLES,
  OVERSIGHT_READ_ROLES,
  RECEPTION_ROLES,
  stationWriteRoles,
  type Station,
} from "@/lib/policy";
import {
  CLINICAL_RANGES,
  ValidationError,
  calculateBmi,
  cleanText,
  isUniqueViolation,
  optionalNumber,
  requireText,
  toActionError,
} from "@/lib/action-errors";

type StationType = Station;

async function assertStation(station: string, opts: { allowInactive?: boolean } = {}): Promise<Station> {
  return assertKnownStation(String(station ?? ""), opts);
}

function formatDDMMYYYY_HHMMSS(dateInput: Date | string | null | undefined): string {
  if (!dateInput) return "-";
  const d = new Date(dateInput);
  if (isNaN(d.getTime())) return "-";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(d.getDate())}${pad(d.getMonth() + 1)}${d.getFullYear()}, ${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

// =========================================================================
// 1. RECEPTION: CHECK-IN + EXACT PACKAGE ROUTING
// =========================================================================

function alreadyCheckedInMessage(e: { checkedInAt?: Date | string | null; checkedInByName?: string | null }) {
  const at = e.checkedInAt
    ? new Date(e.checkedInAt).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", hour12: true, timeZone: "Asia/Kolkata" })
    : "";
  const who = e.checkedInByName ? ` by ${e.checkedInByName}` : "";
  return `Already checked in${who}${at ? ` at ${at}` : ""}. Nothing was changed. Use "Edit details" if something must be corrected.`;
}

export async function receptionCheckIn(params: {
  employeeId: string;
  campId: string;
  heightCm: string;
  weightKg: string;
  customServiceIds?: string[];
  specialContainerRequired?: boolean;
  specialContainerName?: string;
  /** Set after reception confirms the warning "already checked in at another site". */
  confirmOtherSite?: boolean;
  /** Certificate validity for this employee in months; "" = client default; undefined = unchanged. */
  validityMonths?: number | string | null;
  /**
   * Sent by the Reception check-in form: this is a NEW check-in. If someone else already checked the
   * person in (two receptionists, same person), it is refused and nothing is overwritten.
   */
  expectNew?: boolean;
  /** 0027: duty shift (from the Lists & Content list). Required when the client has shift-wise monitoring on. */
  dutyShift?: string | null;
}) {
  try {
    const actor = await requireUser(RECEPTION_ROLES);
    const { camp: ciCamp } = await assertEmployeeInCamp(actor, params.employeeId, params.campId);
    // Zero-internet camp: camp-day work happens on the camp server while the camp is linked.
    await assertCampWritable(ciCamp);
    let validityMonths: number | null | undefined;
    if (params.validityMonths !== undefined) {
      try {
        validityMonths = parseValidityMonths(params.validityMonths);
      } catch (e) {
        throw new ValidationError(e instanceof Error ? e.message : "Invalid validity.");
      }
    }

    // Duty shift: one of the Super Admin's shifts; required for clients with shift-wise monitoring.
    let dutyShift: string | null | undefined;
    if (params.dutyShift !== undefined && params.dutyShift !== null && String(params.dutyShift).trim()) {
      dutyShift = matchShift(await loadCms(), params.dutyShift);
      if (!dutyShift) throw new ValidationError("Choose a duty shift from the list.");
    }
    const shiftClient = (await db.select({ on: clients.shiftMonitoring }).from(clients).where(eq(clients.id, ciCamp.clientId)).limit(1))[0];

    const heightCm = optionalNumber(params.heightCm, "Height (cm)", CLINICAL_RANGES.heightCm);
    const weightKg = optionalNumber(params.weightKg, "Weight (kg)", CLINICAL_RANGES.weightKg);
    // BMI is only stored when both inputs exist — never a default value.
    const calculatedBmi = calculateBmi(heightCm, weightKg);

    const specialName = cleanText(params.specialContainerName);
    if (params.specialContainerRequired && !specialName) {
      throw new ValidationError("Enter the special container / tube name.");
    }

    const current = (
      await db
        .select({
          uhid: employees.uhid,
          personId: employees.personId,
          checkInStatus: employees.checkInStatus,
          checkedInAt: employees.checkedInAt,
          checkedInByName: employees.checkedInByName,
          checkedInById: employees.checkedInById,
          dutyShift: employees.dutyShift,
          heightCm: employees.heightCm,
          weightKg: employees.weightKg,
          bmi: employees.bmi,
          assignedServiceIds: employees.assignedServiceIds,
          plannedServiceIds: employees.plannedServiceIds,
          campCompletedAt: camps.completedAt,
        })
        .from(employees)
        .leftJoin(camps, eq(camps.id, employees.campId))
        .where(eq(employees.id, params.employeeId))
        .limit(1)
    )[0];

    const wasCheckedIn = current.checkInStatus === "CHECKED_IN";
    if (wasCheckedIn && params.expectNew) {
      // The same desk's own check-in arriving twice (a save kept offline and sent again): already done.
      if (current.checkedInById === actor.id) return { success: true, uhid: current.uhid, bmi: current.bmi, alreadyDone: true };
      throw new ValidationError(alreadyCheckedInMessage(current));
    }
    // Changing an existing check-in (owner 30-11-2026): Reception 15 min, Coordinator until camp completed, Super Admin always.
    if (wasCheckedIn) {
      const rule = checkInEditDecision(actor.role, current.checkedInAt, current.campCompletedAt);
      if (!rule.ok) throw new ValidationError(rule.reason);
    }
    if (shiftClient?.on && !dutyShift && !current.dutyShift) throw new ValidationError("Choose the duty shift (this client has shift-wise monitoring).");

    // Multi-site camps (owner decision 25-11-2026): other camps of the same company whose dates overlap.
    const otherSiteCampIds = await overlappingSiteCampIds(params.campId);
    if (current.personId && current.checkInStatus !== "CHECKED_IN" && otherSiteCampIds.length && !params.confirmOtherSite) {
      const elsewhere = await checkedInAtOtherSite(current.personId, otherSiteCampIds);
      if (elsewhere) {
        return {
          success: false,
          needsConfirmation: true,
          error: `This employee is already checked in at "${elsewhere.campName}" (another site of the same company). Check in here as well?`,
        };
      }
    }

    // The UHID belongs to the PERSON and is issued once, at their first-ever check-in.
    // A returning employee keeps the same UHID; an issued UHID is never regenerated.
    const person = current.personId
      ? (await db.select({ id: persons.id, uhid: persons.uhid }).from(persons).where(eq(persons.id, current.personId)).limit(1))[0]
      : null;
    let uhid = current.uhid;
    let issueToPerson = false;
    // A NEW number is taken inside the save below, only once this desk has won the check-in – a desk that loses
    // a same-moment race no longer uses up a number (load test 02-12-2026: it left gaps in the UHID series).
    let needsNewUhid = false;
    if (person?.uhid) {
      uhid = person.uhid;
    } else if (!uhid || uhid.startsWith("PRE-")) {
      needsNewUhid = true;
      issueToPerson = Boolean(person);
    } else if (person) {
      issueToPerson = true; // legacy visit already had a UHID: record it on the person
    }

    let customServiceIds: string[] | null = null;
    if (params.customServiceIds && params.customServiceIds.length > 0) {
      const valid = await db
        .select({ id: services.id })
        .from(services)
        .where(inArray(services.id, params.customServiceIds));
      customServiceIds = valid.map((v) => v.id);
    }

    // Routing comes from THIS camp's frozen package (Phase 2), plus any person-specific extras.
    const campConfig = await getCampServiceConfig(params.campId);
    // 0026: default = this person's tests (planned at import, else the package's "for everyone" tests);
    // ticks changed at reception replace them and are logged (tests outside the client's plan = extras).
    const beforeTests = visitTests(current.assignedServiceIds, campConfig.serviceIds, campConfig.optionalServiceIds);
    const activeServiceIds = customServiceIds && customServiceIds.length > 0 ? customServiceIds : beforeTests;
    const planForPerson = plannedTests(current.plannedServiceIds, campConfig.serviceIds, campConfig.optionalServiceIds);
    const testDiff = testChanges(beforeTests, activeServiceIds);
    // Desks that actually perform each contracted service (owner decision 25-11-2026).
    const stationsSet = new Set<StationType>(
      stationsForServiceStations((await resolveServices(params.campId, activeServiceIds)).map((s) => s.station))
    );

    // Legacy fallback keyword mapping only if service IDs didn't match any definition
    if (stationsSet.size === 0 && activeServiceIds.length > 0) {
      if (activeServiceIds.some((c) => c.includes("vital"))) stationsSet.add("NURSING_STATION");
      if (activeServiceIds.some((c) => c.includes("cbc") || c.includes("sugar") || c.includes("blood") || c.includes("phleb"))) {
        stationsSet.add("PHLEBOTOMY");
      }
      if (activeServiceIds.some((c) => c.includes("pft") || c.includes("spiro"))) stationsSet.add("SPIROMETRY_PFT");
      if (activeServiceIds.some((c) => c.includes("audio"))) stationsSet.add("AUDIOMETRY");
      if (activeServiceIds.some((c) => c.includes("xray"))) stationsSet.add("CHEST_XRAY");
      if (activeServiceIds.some((c) => c.includes("ecg"))) stationsSet.add("ECG");
      if (activeServiceIds.some((c) => c.includes("doc"))) {
        stationsSet.add("FIELD_DOCTOR_EXAM");
        stationsSet.add("OFFICE_DOCTOR_REVIEW");
      }
    }

    // Person UHID, visit update and checklist rows commit together, or not at all.
    const now = new Date();
    await withTransaction(async (tx) => {
      // Two desks saving the same person at the same moment: only the first one goes through.
      // The visit row is updated only if it is still in the state read above; otherwise nothing is written.
      const claimed = await tx
        .update(employees)
        .set(
          wasCheckedIn
            ? { detailsEditedAt: now, detailsEditedByName: actor.name }
            : { checkInStatus: "CHECKED_IN", checkedInAt: now, checkedInById: actor.id, checkedInByName: actor.name }
        )
        .where(and(eq(employees.id, params.employeeId), eq(employees.checkInStatus, current.checkInStatus)))
        .returning({ id: employees.id });
      if (!claimed.length) {
        const latest = (
          await tx
            .select({ checkedInAt: employees.checkedInAt, checkedInByName: employees.checkedInByName })
            .from(employees)
            .where(eq(employees.id, params.employeeId))
        )[0];
        throw new ValidationError(alreadyCheckedInMessage(latest ?? {}));
      }
      if (stationsSet.size > 0) {
        // Unique (visit, station) index: existing rows are left untouched.
        await tx
          .insert(stationChecklist)
          .values(
            Array.from(stationsSet).map((station) => ({
              id: `chk_${nanoid(10)}`,
              employeeId: params.employeeId,
              campId: params.campId,
              station,
              arrivalStatus: "PENDING" as const,
              isLocked: false,
            }))
          )
          .onConflictDoNothing();
      }

      // Reception's part of Vitals & Anthropometry is done once height AND weight are recorded.
      // If either is missing, the station stays pending (never assumed).
      await tx
        .update(stationChecklist)
        .set(
          heightCm && weightKg
            ? { arrivalStatus: "COMPLETED", status: "COMPLETED", completedAt: new Date(), completedBy: actor.name }
            : { arrivalStatus: "PENDING", status: "PENDING", completedAt: null, completedBy: null }
        )
        .where(
          and(
            eq(stationChecklist.employeeId, params.employeeId),
            eq(stationChecklist.campId, params.campId),
            eq(stationChecklist.station, "VITALS_ANTHROPOMETRY")
          )
        );

      // Pre-registrations at the company's other overlapping sites → "Attended at other site".
      if (current.personId) await markAttendedOtherSite(tx, current.personId, otherSiteCampIds);

      // Reception changed this person's tests: log each change (extra = not in the client's plan).
      if (testDiff.added.length || testDiff.removed.length) {
        await tx.insert(visitTestChanges).values([
          ...testDiff.added.map((sid) => ({ id: `vtc_${nanoid(10)}`, employeeId: params.employeeId, campId: params.campId, serviceId: sid, action: "ADD", source: "RECEPTION", isExtra: !planForPerson.includes(sid), byUserId: actor.id, byName: actor.name })),
          ...testDiff.removed.map((sid) => ({ id: `vtc_${nanoid(10)}`, employeeId: params.employeeId, campId: params.campId, serviceId: sid, action: "REMOVE", source: "RECEPTION", isExtra: false, byUserId: actor.id, byName: actor.name })),
        ]);
      }

      // LAST: the UHID number. Taking it locks the number counter until this save ends, so it comes after
      // everything else – the lock is held as briefly as possible and many desks can check in at once.
      if (needsNewUhid) uhid = await generateNextUhid(tx);
      if (issueToPerson && person) {
        await tx.update(persons).set({ uhid, updatedAt: new Date() }).where(eq(persons.id, person.id));
      }
      await tx
        .update(employees)
        .set({
          uhid,
          heightCm,
          weightKg,
          bmi: calculatedBmi,
          assignedServiceIds: activeServiceIds,
          ...(dutyShift ? { dutyShift } : {}),
          ...(validityMonths !== undefined ? { validityMonths } : {}),
          ...(params.specialContainerRequired !== undefined
            ? {
                specialContainerRequired: params.specialContainerRequired,
                specialContainerName: params.specialContainerRequired ? specialName : null,
              }
            : {}),
        })
        .where(eq(employees.id, params.employeeId));
    });

    await writeAudit(actor, {
      action: wasCheckedIn ? "RECEPTION_CHECKIN_UPDATED" : "RECEPTION_CHECKIN",
      entityType: "EMPLOYEE",
      entityId: params.employeeId,
      previousState: current,
      newState: { uhid, heightCm, weightKg, bmi: calculatedBmi, customServiceIds, stations: Array.from(stationsSet), ...(dutyShift ? { dutyShift } : {}) },
    });

    revalidatePath("/reception");
    revalidatePath("/admin");
    return { success: true, uhid, bmi: calculatedBmi };
  } catch (err: unknown) {
    return { success: false, error: toActionError(err, "Check-in failed.") };
  }
}

// =========================================================================
// 2. UNIVERSAL STATION QUEUE + ARRIVAL TOGGLE + LOCK STATUS
// =========================================================================

/**
 * Desk list. With `opts` (the desk screens): only the chosen tab (waiting / done), matching the search,
 * at most `limit` people – big camps load fast, search finds anyone. Without `opts`: everyone (other callers).
 */
export async function getStationEmployeesWithStatus(
  campId: string,
  station: StationType,
  opts?: { tab?: "pending" | "completed"; search?: string; limit?: number }
) {
  try {
    await requireStationRead(await assertStation(station), campId);
    const listFilters = [eq(employees.campId, campId), eq(employees.checkInStatus, "CHECKED_IN")];
    if (opts?.tab === "completed") listFilters.push(eq(stationChecklist.arrivalStatus, "COMPLETED"));
    if (opts?.tab === "pending") listFilters.push(sql`coalesce(${stationChecklist.arrivalStatus}::text, 'PENDING') <> 'COMPLETED'`);
    const term = String(opts?.search ?? "").trim();
    if (term) {
      const like = `%${term.replace(/[%_\\]/g, (m) => "\\" + m)}%`;
      listFilters.push(or(ilike(employees.fullName, like), ilike(employees.empCode, like), ilike(employees.uhid, like), ilike(agencies.name, like))!);
    }
    const rows = await db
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
        agencyName: agencies.name,
        checkInStatus: employees.checkInStatus,
        heightCm: employees.heightCm,
        weightKg: employees.weightKg,
        bmi: employees.bmi,
        dutyShift: employees.dutyShift,
        labKitBarcode: employees.labKitBarcode,
        barcodeLocked: employees.barcodeLocked,
        bloodCollected: employees.bloodCollected,
        urineCollected: employees.urineCollected,
        extraSamples: employees.extraSamples,
        specialContainerRequired: employees.specialContainerRequired,
        specialContainerName: employees.specialContainerName,
        specialContainerCollected: employees.specialContainerCollected,
        handoverVerified: employees.handoverVerified,
        handoverBatchNumber: employees.handoverBatchNumber,
        nurseBpSystolic: employees.nurseBpSystolic,
        nurseBpDiastolic: employees.nurseBpDiastolic,
        nursePulseBpm: employees.nursePulseBpm,
        nurseSpo2: employees.nurseSpo2,
        nurseVisionDistanceRight: employees.nurseVisionDistanceRight,
        nurseVisionDistanceLeft: employees.nurseVisionDistanceLeft,
        nurseVisionNearRight: employees.nurseVisionNearRight,
        nurseVisionNearLeft: employees.nurseVisionNearLeft,
        nurseColorVision: employees.nurseColorVision,
        doctorBpSystolic: employees.doctorBpSystolic,
        doctorBpDiastolic: employees.doctorBpDiastolic,
        doctorPulseBpm: employees.doctorPulseBpm,
        doctorSpo2: employees.doctorSpo2,
        doctorVitalsRewritten: employees.doctorVitalsRewritten,
        checklistId: stationChecklist.id,
        arrivalStatus: stationChecklist.arrivalStatus,
        isLocked: stationChecklist.isLocked,
        completedAt: stationChecklist.completedAt,
      })
      .from(employees)
      .leftJoin(agencies, eq(employees.agencyId, agencies.id))
      .leftJoin(
        stationChecklist,
        and(
          eq(stationChecklist.employeeId, employees.id),
          eq(stationChecklist.campId, campId),
          eq(stationChecklist.station, station)
        )
      )
      .where(and(...listFilters))
      .orderBy(employees.fullName)
      .limit(opts ? Math.min(Math.max(opts.limit ?? 100, 1), 500) : 100000);

    // Phlebotomy: the samples added in settings that each person's package needs (Stool, ...).
    const needed = station === "PHLEBOTOMY" ? await neededSamplesFor(campId, Array.from(new Set(rows.map((r) => r.id)))) : new Map<string, string[]>();
    // Deduplicate by employee id (duplicate checklist rows exist in legacy data)
    const seen = new Set<string>();
    const uniqueRows = [];
    for (const r of rows) {
      if (!seen.has(r.id)) {
        seen.add(r.id);
        uniqueRows.push({
          ...r,
          agencyName: r.agencyName || "Direct Payroll",
          arrivalStatus: r.arrivalStatus || "PENDING",
          isLocked: Boolean(r.isLocked),
          neededSamples: needed.get(r.id) ?? [],
        });
      }
    }
    return uniqueRows;
  } catch (err: unknown) {
    console.error("getStationEmployeesWithStatus error:", err);
    return [];
  }
}

/** Waiting / done counts for a desk (one small query instead of the whole list). */
export async function getStationCounts(campId: string, station: StationType) {
  try {
    await requireStationRead(await assertStation(station), campId);
    const r = (
      await db
        .select({
          total: sql<number>`count(*)::int`,
          done: sql<number>`count(*) filter (where ${stationChecklist.arrivalStatus} = 'COMPLETED')::int`,
        })
        .from(employees)
        .leftJoin(stationChecklist, and(eq(stationChecklist.employeeId, employees.id), eq(stationChecklist.campId, campId), eq(stationChecklist.station, station)))
        .where(and(eq(employees.campId, campId), eq(employees.checkInStatus, "CHECKED_IN")))
    )[0];
    return { waiting: (r?.total ?? 0) - (r?.done ?? 0), done: r?.done ?? 0 };
  } catch {
    return { waiting: 0, done: 0 };
  }
}

// NOTE (Phase 1): unused `markEmployeeArrivedAtStation` removed; use toggleEmployeeArrivalAtStation.

export async function toggleEmployeeArrivalAtStation(params: {
  employeeId: string;
  campId: string;
  station: StationType;
  /** "Keep and retry": the wanted state, so a replayed press never flips it back. */
  want?: "ARRIVED" | "PENDING";
}) {
  try {
    const station = await assertStation(params.station);
    // Queue management: on doctor desks the Coordinator / Super Admin may also mark arrival.
    const { user } = await requireStationArrival(station, params.campId);
    await assertEmployeeInCamp(user, params.employeeId, params.campId);

    const existing = await db
      .select({ id: stationChecklist.id, arrivalStatus: stationChecklist.arrivalStatus })
      .from(stationChecklist)
      .where(
        and(
          eq(stationChecklist.employeeId, params.employeeId),
          eq(stationChecklist.campId, params.campId),
          eq(stationChecklist.station, station)
        )
      )
      .limit(1);

    if (existing.length === 0) {
      await db.insert(stationChecklist).values({
        id: `chk_${nanoid(10)}`,
        employeeId: params.employeeId,
        campId: params.campId,
        station,
        arrivalStatus: "ARRIVED",
        arrivedAt: new Date(),
        isLocked: false,
      });
      return { success: true, arrivalStatus: "ARRIVED" as const };
    }

    const current = existing[0].arrivalStatus;
    if (current === "COMPLETED") return { success: true, arrivalStatus: "COMPLETED" as const };
    // "Keep and retry": a replayed press says which state it wants, so repeating it is harmless.
    if (params.want && params.want === current) return { success: true, arrivalStatus: current };

    const nextStatus = current === "ARRIVED" ? "PENDING" : "ARRIVED";
    await db
      .update(stationChecklist)
      .set({ arrivalStatus: nextStatus, arrivedAt: nextStatus === "ARRIVED" ? new Date() : null })
      .where(eq(stationChecklist.id, existing[0].id));

    revalidatePath("/nurse");
    revalidatePath("/phlebotomy");
    revalidatePath("/doctor/field");
    revalidatePath("/diagnostics");
    return { success: true, arrivalStatus: nextStatus };
  } catch (err: unknown) {
    return { success: false, error: toActionError(err) };
  }
}

// =========================================================================
// 3. NURSING STATION (MANDATORY ARRIVED + EDIT LOCK)
// =========================================================================

/** Arrival + lock gate shared by the two nurse desks. Returns an error result or null. */
async function nurseDeskGate(employeeId: string, campId: string, station: "NURSING_STATION" | "VISION_SCREENING") {
  const row = (
    await db
      .select({ isLocked: stationChecklist.isLocked, arrivalStatus: stationChecklist.arrivalStatus })
      .from(stationChecklist)
      .where(
        and(
          eq(stationChecklist.employeeId, employeeId),
          eq(stationChecklist.campId, campId),
          eq(stationChecklist.station, station)
        )
      )
      .limit(1)
  )[0];
  if (row?.isLocked) {
    return { success: false as const, isLocked: true, error: "Entry is LOCKED. Request Camp Coordinator permission to rewrite." };
  }
  if (row?.arrivalStatus !== "ARRIVED") {
    return { success: false as const, error: "Please click 'Mark As Arrived' first before saving." };
  }
  return null;
}

async function completeNurseDesk(employeeId: string, campId: string, station: "NURSING_STATION" | "VISION_SCREENING", by: string) {
  await db
    .update(stationChecklist)
    .set({ arrivalStatus: "COMPLETED", status: "COMPLETED", isLocked: true, completedAt: new Date(), completedBy: by })
    .where(
      and(eq(stationChecklist.employeeId, employeeId), eq(stationChecklist.campId, campId), eq(stationChecklist.station, station))
    );
}

/**
 * Nurse-Vitals desk: BP, pulse, SpO2 (owner decision 25-11-2026: vitals and vision are
 * separate desks run by different nurses). Vision is saved by submitVisionScreening.
 */
export async function submitNurseVitals(params: {
  employeeId: string;
  campId: string;
  bpSystolic: string;
  bpDiastolic: string;
  pulseBpm: string;
  spo2: string;
  /** Ignored: vision is recorded at the Nurse-Vision desk (submitVisionScreening). */
  visionDistRight?: string;
  visionDistLeft?: string;
  visionNearRight?: string;
  visionNearLeft?: string;
  colorVision?: string;
  /** Ignored: the recorder is always the signed-in user. Kept for call compatibility. */
  nurseName?: string;
}) {
  try {
    const { user } = await requireStationWrite("NURSING_STATION", params.campId);
    await assertEmployeeInCamp(user, params.employeeId, params.campId);
    const gate = await nurseDeskGate(params.employeeId, params.campId, "NURSING_STATION");
    if (gate) return gate;

    const values = {
      nurseBpSystolic: optionalNumber(params.bpSystolic, "BP systolic", CLINICAL_RANGES.bpSystolic),
      nurseBpDiastolic: optionalNumber(params.bpDiastolic, "BP diastolic", CLINICAL_RANGES.bpDiastolic),
      nursePulseBpm: optionalNumber(params.pulseBpm, "Pulse", CLINICAL_RANGES.pulseBpm),
      nurseSpo2: optionalNumber(params.spo2, "SpO2", CLINICAL_RANGES.spo2),
    };
    if (!Object.values(values).some(Boolean)) {
      throw new ValidationError("Enter at least one vital sign (BP, pulse or SpO2).");
    }
    if ((values.nurseBpSystolic && !values.nurseBpDiastolic) || (!values.nurseBpSystolic && values.nurseBpDiastolic)) {
      throw new ValidationError("Enter both systolic and diastolic BP.");
    }
    if (values.nurseBpSystolic && values.nurseBpDiastolic && Number(values.nurseBpDiastolic) >= Number(values.nurseBpSystolic)) {
      throw new ValidationError("Diastolic BP must be lower than systolic BP.");
    }

    // Preserve the previous values (e.g. after an approved correction unlock) in the audit trail.
    const previous = (
      await db
        .select({
          nurseBpSystolic: employees.nurseBpSystolic,
          nurseBpDiastolic: employees.nurseBpDiastolic,
          nursePulseBpm: employees.nursePulseBpm,
          nurseSpo2: employees.nurseSpo2,
          nurseRecordedAt: employees.nurseRecordedAt,
        })
        .from(employees)
        .where(eq(employees.id, params.employeeId))
        .limit(1)
    )[0];

    await db
      .update(employees)
      .set({ ...values, nurseRecordedAt: new Date() })
      .where(eq(employees.id, params.employeeId));
    await completeNurseDesk(params.employeeId, params.campId, "NURSING_STATION", user.name);

    const wasRecorded = Boolean(previous?.nurseBpSystolic || previous?.nursePulseBpm || previous?.nurseSpo2);
    await writeAudit(user, {
      action: wasRecorded ? "NURSE_VITALS_CORRECTED" : "NURSE_VITALS_RECORDED",
      entityType: "EMPLOYEE",
      entityId: params.employeeId,
      previousState: wasRecorded ? previous : null,
      newState: values,
    });

    revalidatePath("/nurse");
    return { success: true };
  } catch (err: unknown) {
    return { success: false, error: toActionError(err) };
  }
}

/** Nurse-Vision desk: distance / near vision and colour vision. "Not tested" stays empty. */
export async function submitVisionScreening(params: {
  employeeId: string;
  campId: string;
  visionDistRight: string;
  visionDistLeft: string;
  visionNearRight: string;
  visionNearLeft: string;
  colorVision: string;
  /** Phase 3C: fields saved while still the pre-filled template text. */
  templateFields?: string[];
}) {
  try {
    const { user } = await requireStationWrite("VISION_SCREENING", params.campId);
    await assertEmployeeInCamp(user, params.employeeId, params.campId);
    const gate = await nurseDeskGate(params.employeeId, params.campId, "VISION_SCREENING");
    if (gate) return gate;

    const values = {
      nurseVisionDistanceRight: cleanText(params.visionDistRight),
      nurseVisionDistanceLeft: cleanText(params.visionDistLeft),
      nurseVisionNearRight: cleanText(params.visionNearRight),
      nurseVisionNearLeft: cleanText(params.visionNearLeft),
      nurseColorVision: cleanText(params.colorVision),
    };
    if (!Object.values(values).some(Boolean)) {
      throw new ValidationError("Record at least one vision result (distance, near or colour vision).");
    }

    const previous = (
      await db
        .select({
          nurseVisionDistanceRight: employees.nurseVisionDistanceRight,
          nurseVisionDistanceLeft: employees.nurseVisionDistanceLeft,
          nurseVisionNearRight: employees.nurseVisionNearRight,
          nurseVisionNearLeft: employees.nurseVisionNearLeft,
          nurseColorVision: employees.nurseColorVision,
        })
        .from(employees)
        .where(eq(employees.id, params.employeeId))
        .limit(1)
    )[0];

    const visionTemplateFields = cleanTemplateFields("VISION_SCREENING", params.templateFields);
    await db.update(employees).set({ ...values, visionTemplateFields }).where(eq(employees.id, params.employeeId));
    await completeNurseDesk(params.employeeId, params.campId, "VISION_SCREENING", user.name);

    const wasRecorded = Boolean(previous && Object.values(previous).some(Boolean));
    await writeAudit(user, {
      action: wasRecorded ? "VISION_SCREENING_CORRECTED" : "VISION_SCREENING_RECORDED",
      entityType: "EMPLOYEE",
      entityId: params.employeeId,
      previousState: wasRecorded ? previous : null,
      newState: { ...values, templateFields: visionTemplateFields },
    });

    revalidatePath("/nurse");
    return { success: true };
  } catch (err: unknown) {
    return { success: false, error: toActionError(err) };
  }
}

// =========================================================================
// 4. PHLEBOTOMY: DUPLICATE CHECK + MULTI-BATCH HANDOVER
// =========================================================================

export async function checkBarcodeAvailability(params: { barcode: string; employeeId: string }) {
  try {
    const user = await requireUser(stationWriteRoles("PHLEBOTOMY"));
    const clean = String(params.barcode || "").trim().toUpperCase();
    if (!clean) return { available: true };

    const target = (
      await db.select({ campId: employees.campId, uhid: employees.uhid, empCode: employees.empCode, kit: employees.labKitBarcode, locked: employees.barcodeLocked }).from(employees).where(eq(employees.id, params.employeeId)).limit(1)
    )[0];
    if (!target?.campId) return { available: false, error: "Employee not found." };
    await assertCampAccess(user, target.campId);
    if (target.locked && target.kit === clean) return { available: true };
    // Wrong scan (UHID / employee code / not a kit number) is shown at once (owner 09-12-2026).
    const check = checkKitBarcode(clean, target, (await loadSamplesConfig()).kitFormat);
    if (!check.ok) return { available: false, badFormat: true, error: check.error };
    const taken = await kitTakenBy(check.code, params.employeeId, target.campId);
    if (taken) return { available: false, error: taken };
    return { available: true };
  } catch (err: unknown) {
    // Fail closed: if availability cannot be verified, do not report the barcode as free.
    return { available: false, error: toActionError(err, "Could not verify barcode availability.") };
  }
}

/**
 * Another person already has this kit (owner 09-12-2026): the same code anywhere, or – in the same camp – the same
 * 9-digit main number (kit 397518453 and its tube sticker 397518453F belong to ONE person). Null = free.
 */
async function kitTakenBy(code: string, employeeId: string, campId: string): Promise<string | null> {
  const main = kitMain(code);
  const rows = await db
    .select({ id: employees.id, fullName: employees.fullName, uhid: employees.uhid, campId: employees.campId, kit: employees.labKitBarcode })
    .from(employees)
    .where(or(eq(employees.labKitBarcode, code), and(eq(employees.campId, campId), ilike(employees.labKitBarcode, `${main}%`))))
    .limit(20);
  const other = rows.find((r) => r.id !== employeeId && (r.kit === code || (r.campId === campId && kitMain(r.kit) === main)));
  if (!other) return null;
  return other.campId === campId
    ? `DUPLICATE KIT BLOCKED: "${code}" (kit ${main}) is already locked to ${other.fullName} (${other.uhid}). Use a new kit – do not draw blood with this one.`
    : `DUPLICATE KIT BLOCKED: "${code}" is already used in another camp. Use a new kit.`;
}

/**
 * STEP 1 at phlebotomy (owner 09-12-2026): lock the kit to the person BEFORE blood is drawn. Needs the network on
 * purpose – the phlebotomist sees a confirmed "LOCKED" screen from the server, never a hope. Safe to press again.
 */
export async function lockPhlebotomyKit(params: { employeeId: string; campId: string; scannedBarcode: string }) {
  try {
    const { user } = await requireStationWrite("PHLEBOTOMY", params.campId);
    await assertEmployeeInCamp(user, params.employeeId, params.campId);
    const chk = await db
      .select({ arrivalStatus: stationChecklist.arrivalStatus })
      .from(stationChecklist)
      .where(and(eq(stationChecklist.employeeId, params.employeeId), eq(stationChecklist.campId, params.campId), eq(stationChecklist.station, "PHLEBOTOMY")))
      .limit(1);
    if (chk[0]?.arrivalStatus === "PENDING") return { success: false as const, error: "Please click 'Mark As Arrived' first." };
    const emp = (
      await db
        .select({ id: employees.id, fullName: employees.fullName, uhid: employees.uhid, empCode: employees.empCode, labKitBarcode: employees.labKitBarcode, barcodeLocked: employees.barcodeLocked })
        .from(employees)
        .where(eq(employees.id, params.employeeId))
        .limit(1)
    )[0];
    if (!emp) return { success: false as const, error: "Employee not found." };
    const cfg = await loadSamplesConfig();
    const check = checkKitBarcode(params.scannedBarcode, emp, cfg.kitFormat);
    if (!check.ok) return { success: false as const, badFormat: true, error: check.error };
    if (emp.barcodeLocked && emp.labKitBarcode === check.code) return { success: true as const, kit: check.code, fullName: emp.fullName, already: true };
    if (emp.barcodeLocked && emp.labKitBarcode)
      return { success: false as const, error: `BARCODE LOCKED: ${emp.fullName} is already locked to "${emp.labKitBarcode}". Use that kit, or request Camp Coordinator unlock.` };
    const taken = await kitTakenBy(check.code, emp.id, params.campId);
    if (taken) return { success: false as const, isDuplicate: true, error: taken };
    try {
      await db.update(employees).set({ labKitBarcode: check.code, barcodeLocked: true }).where(eq(employees.id, emp.id));
    } catch (err) {
      if (isUniqueViolation(err)) return { success: false as const, isDuplicate: true, error: `DUPLICATE KIT BLOCKED: "${check.code}" was just locked at another desk. Use a new kit.` };
      throw err;
    }
    await writeAudit(user, {
      action: "PHLEBOTOMY_KIT_LOCKED",
      entityType: "EMPLOYEE",
      entityId: emp.id,
      previousState: { labKitBarcode: emp.labKitBarcode },
      newState: { labKitBarcode: check.code },
    });
    return { success: true as const, kit: check.code, fullName: emp.fullName, already: false };
  } catch (err) {
    return { success: false as const, error: toActionError(err, "Could not lock the kit. Check the network and press Lock again.") };
  }
}

export async function submitPhlebotomyCollection(params: {
  employeeId: string;
  campId: string;
  scannedBarcode: string;
  bloodCollected: boolean;
  urineCollected: boolean;
  specialContainerCollected?: boolean;
  /** Samples added in settings (Stool, ...): key -> collected now. */
  extraSamples?: Record<string, boolean>;
  /** Ignored: the collector is always the signed-in user. */
  phlebotomistName?: string;
}) {
  try {
    const { user } = await requireStationWrite("PHLEBOTOMY", params.campId);
    await assertEmployeeInCamp(user, params.employeeId, params.campId);

    const chkRows = await db
      .select({ arrivalStatus: stationChecklist.arrivalStatus })
      .from(stationChecklist)
      .where(
        and(
          eq(stationChecklist.employeeId, params.employeeId),
          eq(stationChecklist.campId, params.campId),
          eq(stationChecklist.station, "PHLEBOTOMY")
        )
      )
      .limit(1);

    if (chkRows.length > 0 && chkRows[0].arrivalStatus === "PENDING") {
      return { success: false, error: "Please click 'Mark As Arrived' first before saving sample collection." };
    }

    const rawBarcode = String(params.scannedBarcode || "").trim().toUpperCase();
    if (!rawBarcode) return { success: false, error: "Scan or enter the kit barcode." };

    const empRows = await db
      .select({
        id: employees.id,
        fullName: employees.fullName,
        uhid: employees.uhid,
        empCode: employees.empCode,
        labKitBarcode: employees.labKitBarcode,
        barcodeLocked: employees.barcodeLocked,
        specialContainerRequired: employees.specialContainerRequired,
        bloodCollected: employees.bloodCollected,
        urineCollected: employees.urineCollected,
        specialContainerCollected: employees.specialContainerCollected,
        extraSamples: employees.extraSamples,
      })
      .from(employees)
      .where(eq(employees.id, params.employeeId))
      .limit(1);

    if (empRows.length === 0) return { success: false, error: "Employee not found." };
    const emp = empRows[0];
    // A kit already locked to this person is kept as it is; a new kit must be a real kit number (owner 09-12-2026).
    const samplesCfg = await loadSamplesConfig();
    let cleanBarcode = rawBarcode;
    if (!(emp.barcodeLocked && emp.labKitBarcode === rawBarcode)) {
      const check = checkKitBarcode(rawBarcode, { uhid: emp.uhid, empCode: emp.empCode }, samplesCfg.kitFormat);
      if (!check.ok) return { success: false, badFormat: true, error: check.error };
      cleanBarcode = check.code;
    }

    if (emp.barcodeLocked && emp.labKitBarcode && emp.labKitBarcode !== cleanBarcode) {
      return {
        success: false,
        error: `BARCODE LOCKED: ${emp.fullName} is locked to "${emp.labKitBarcode}". Request Camp Coordinator unlock to change.`,
      };
    }

    const taken = await kitTakenBy(cleanBarcode, params.employeeId, params.campId);
    if (taken) return { success: false, isDuplicate: true, error: taken };

    const specialCollected = Boolean(params.specialContainerCollected);
    // Added samples: only known, active ones; a sample already collected keeps its time.
    const known = new Set(samplesCfg.samples.filter((x) => x.active).map((x) => x.key));
    const extra: Record<string, string> = { ...(emp.extraSamples ?? {}) };
    for (const [k, on] of Object.entries(params.extraSamples ?? {})) {
      if (!known.has(k)) continue;
      if (on && !extra[k]) extra[k] = new Date().toISOString();
      if (!on && extra[k]) delete extra[k];
    }
    const anyExtra = Object.keys(extra).length > 0;
    if (!params.bloodCollected && !params.urineCollected && !specialCollected && !anyExtra) {
      return { success: false, error: "Mark at least Blood, Urine, or Special Container as collected." };
    }

    try {
      await db
        .update(employees)
        .set({
          labKitBarcode: cleanBarcode,
          barcodeLocked: true,
          bloodCollected: params.bloodCollected,
          urineCollected: params.urineCollected,
          specialContainerCollected: specialCollected,
          extraSamples: extra,
          samplesCollectedAt: new Date(),
        })
        .where(eq(employees.id, params.employeeId));
    } catch (err) {
      // The DB unique index catches concurrent double-assignment that slipped past the check above.
      if (isUniqueViolation(err)) {
        return {
          success: false,
          isDuplicate: true,
          error: `DUPLICATE BARCODE BLOCKED: "${cleanBarcode}" was just assigned at another desk. Use a new kit.`,
        };
      }
      throw err;
    }

    const neededList = (await neededSamplesFor(params.campId, [params.employeeId], samplesCfg)).get(params.employeeId) ?? [];
    const isAllRequiredDone = phleboComplete({
      bloodCollected: params.bloodCollected,
      urineCollected: params.urineCollected,
      specialContainerRequired: emp.specialContainerRequired,
      specialContainerCollected: specialCollected,
      extraSamples: extra,
      neededSamples: neededList,
    });

    await db
      .update(stationChecklist)
      .set({
        arrivalStatus: isAllRequiredDone ? "COMPLETED" : "ARRIVED",
        completedAt: isAllRequiredDone ? new Date() : null,
        completedBy: user.name,
      })
      .where(
        and(
          eq(stationChecklist.employeeId, params.employeeId),
          eq(stationChecklist.campId, params.campId),
          eq(stationChecklist.station, "PHLEBOTOMY")
        )
      );

    await writeAudit(user, {
      action: "PHLEBOTOMY_COLLECTION_SAVED",
      entityType: "EMPLOYEE",
      entityId: params.employeeId,
      previousState: {
        labKitBarcode: emp.labKitBarcode,
        bloodCollected: emp.bloodCollected,
        urineCollected: emp.urineCollected,
        specialContainerCollected: emp.specialContainerCollected,
        extraSamples: emp.extraSamples ?? {},
      },
      newState: {
        labKitBarcode: cleanBarcode,
        bloodCollected: params.bloodCollected,
        urineCollected: params.urineCollected,
        specialContainerCollected: specialCollected,
        extraSamples: extra,
      },
    });

    revalidatePath("/phlebotomy");
    return { success: true, fullySecured: isAllRequiredDone };
  } catch (err: unknown) {
    return { success: false, error: toActionError(err) };
  }
}

export async function lookupAndVerifySampleByBarcode(params: {
  campId: string;
  scannedBarcode: string;
  markUrineCollected?: boolean;
  /** A sample added in settings to mark as dropped / received (e.g. "stool"). */
  markSample?: string;
}) {
  try {
    const { user } = await requireStationWrite("PHLEBOTOMY", params.campId);
    const cleanBarcode = String(params.scannedBarcode || "").trim().toUpperCase();
    const rows = await db
      .select({
        id: employees.id,
        fullName: employees.fullName,
        uhid: employees.uhid,
        empCode: employees.empCode,
        agencyName: agencies.name,
        labKitBarcode: employees.labKitBarcode,
        bloodCollected: employees.bloodCollected,
        urineCollected: employees.urineCollected,
        extraSamples: employees.extraSamples,
        specialContainerRequired: employees.specialContainerRequired,
        specialContainerName: employees.specialContainerName,
        specialContainerCollected: employees.specialContainerCollected,
        handoverVerified: employees.handoverVerified,
        handoverBatchNumber: employees.handoverBatchNumber,
        handoverRiderName: employees.handoverRiderName,
      })
      .from(employees)
      .leftJoin(agencies, eq(employees.agencyId, agencies.id))
      .where(and(eq(employees.campId, params.campId), eq(employees.labKitBarcode, cleanBarcode)))
      .limit(1);

    if (rows.length === 0) {
      return { success: false, error: `No employee found in this selected camp with barcode "${cleanBarcode}".` };
    }

    const emp = rows[0];

    // Samples added in settings (Stool, ...): mark this one as received.
    if (params.markSample) {
      const samplesCfg = await loadSamplesConfig();
      const def = samplesCfg.samples.find((x) => x.key === params.markSample && x.active);
      if (!def) return { success: false, error: "Unknown sample." };
      const needed = (await neededSamplesFor(params.campId, [emp.id], samplesCfg)).get(emp.id) ?? [];
      const extra: Record<string, string> = { ...(emp.extraSamples ?? {}) };
      const base = { ...emp, extraSamples: extra, agencyName: emp.agencyName || "Direct Payroll", neededSamples: needed };
      if (!needed.includes(def.key)) {
        return { success: false, error: `${emp.fullName} does not need a ${def.name} sample (not in the package).` };
      }
      if (extra[def.key]) return { success: true, employee: base, sampleUpdated: false, urineUpdated: false };
      extra[def.key] = new Date().toISOString();
      await db.update(employees).set({ extraSamples: extra, samplesCollectedAt: new Date() }).where(eq(employees.id, emp.id));
      if (phleboComplete({ ...emp, extraSamples: extra, neededSamples: needed })) {
        await db
          .update(stationChecklist)
          .set({ arrivalStatus: "COMPLETED", completedAt: new Date(), completedBy: user.name })
          .where(and(eq(stationChecklist.employeeId, emp.id), eq(stationChecklist.campId, params.campId), eq(stationChecklist.station, "PHLEBOTOMY")));
      }
      await writeAudit(user, {
        action: "PHLEBOTOMY_SAMPLE_RECEIVED",
        entityType: "EMPLOYEE",
        entityId: emp.id,
        previousState: { [def.key]: null },
        newState: { [def.key]: extra[def.key], barcode: cleanBarcode },
      });
      revalidatePath("/phlebotomy");
      return { success: true, employee: base, sampleUpdated: true, urineUpdated: false };
    }

    if (params.markUrineCollected && !emp.urineCollected) {
      await db
        .update(employees)
        .set({ urineCollected: true, samplesCollectedAt: new Date() })
        .where(eq(employees.id, emp.id));

      const needed = (await neededSamplesFor(params.campId, [emp.id])).get(emp.id) ?? [];
      const isAllDone = phleboComplete({ ...emp, urineCollected: true, neededSamples: needed });

      if (isAllDone) {
        await db
          .update(stationChecklist)
          .set({ arrivalStatus: "COMPLETED", completedAt: new Date(), completedBy: user.name })
          .where(
            and(
              eq(stationChecklist.employeeId, emp.id),
              eq(stationChecklist.campId, params.campId),
              eq(stationChecklist.station, "PHLEBOTOMY")
            )
          );
      }

      await writeAudit(user, {
        action: "PHLEBOTOMY_URINE_COLLECTED",
        entityType: "EMPLOYEE",
        entityId: emp.id,
        previousState: { urineCollected: false },
        newState: { urineCollected: true, barcode: cleanBarcode },
      });

      revalidatePath("/phlebotomy");
      return {
        success: true,
        employee: { ...emp, urineCollected: true, agencyName: emp.agencyName || "Direct Payroll", neededSamples: needed },
        urineUpdated: true,
      };
    }

    const neededHere = (await neededSamplesFor(params.campId, [emp.id])).get(emp.id) ?? [];
    return { success: true, employee: { ...emp, agencyName: emp.agencyName || "Direct Payroll", neededSamples: neededHere }, urineUpdated: false };
  } catch (err: unknown) {
    return { success: false, error: toActionError(err) };
  }
}

export async function submitPhlebotomyHandover(params: {
  campId: string;
  phleboName: string;
  riderName: string;
  phleboAcknowledged: boolean;
  riderAcknowledged: boolean;
  handoverType?: "CAMP_TO_RIDER" | "RIDER_TO_LAB";
  verifiedEmployeeIds: string[];
  notes?: string;
}) {
  try {
    const { user } = await requireStationWrite("PHLEBOTOMY", params.campId);

    const ids = Array.from(new Set(params.verifiedEmployeeIds || []));
    if (ids.length === 0) {
      return { success: false, error: "Scan at least one sample barcode before confirming handover." };
    }
    if (!params.phleboAcknowledged || !params.riderAcknowledged) {
      return { success: false, error: "Both Phlebotomist and Rider must acknowledge the handover." };
    }
    const phleboName = requireText(params.phleboName, "Phlebotomist name");
    const riderName = requireText(params.riderName, "Rider name");
    const handoverType = params.handoverType === "RIDER_TO_LAB" ? "RIDER_TO_LAB" : "CAMP_TO_RIDER";

    await assertEmployeesInCamp(user, ids, params.campId);

    // Phase 2: batch numbers are unique per camp (DB index). If another desk takes the same
    // number at the same moment, retry with the next one. Batch + sample updates are atomic.
    // TODO(Phase 7): per-sample custody events.
    const handoverId = `hnd_${nanoid(10)}`;
    const now = new Date();
    let nextBatchNumber = 0;
    for (let attempt = 1; ; attempt++) {
      try {
        nextBatchNumber = await withTransaction(async (tx) => {
          const prev = await tx
            .select({ batchNumber: phlebotomyHandovers.batchNumber })
            .from(phlebotomyHandovers)
            .where(eq(phlebotomyHandovers.campId, params.campId))
            .orderBy(desc(phlebotomyHandovers.batchNumber))
            .limit(1);
          const batch = (prev[0]?.batchNumber || 0) + 1;
          await tx.insert(phlebotomyHandovers).values({
            id: handoverId,
            campId: params.campId,
            batchNumber: batch,
            phleboName,
            riderName,
            phleboAcknowledged: params.phleboAcknowledged,
            riderAcknowledged: params.riderAcknowledged,
            handoverType,
            totalVerifiedCount: ids.length,
            verifiedEmployeeIds: ids,
            notes: cleanText(params.notes),
            handedOverAt: now,
          });
          await tx
            .update(employees)
            .set({
              handoverVerified: true,
              handoverBatchNumber: batch,
              handoverVerifiedAt: now,
              handoverRiderName: riderName,
              handoverPhleboName: phleboName,
            })
            .where(and(eq(employees.campId, params.campId), inArray(employees.id, ids)));
          return batch;
        });
        break;
      } catch (err) {
        if (isUniqueViolation(err) && attempt < 5) continue;
        throw err;
      }
    }

    await writeAudit(user, {
      action: `PHLEBOTOMY_HANDOVER_${handoverType}`,
      entityType: "PHLEBOTOMY_HANDOVER",
      entityId: handoverId,
      newState: { campId: params.campId, batchNumber: nextBatchNumber, phleboName, riderName, count: ids.length, employeeIds: ids },
    });

    revalidatePath("/phlebotomy");
    return { success: true, handoverId, batchNumber: nextBatchNumber };
  } catch (err: unknown) {
    return { success: false, error: toActionError(err) };
  }
}

// =========================================================================
// 5. ON-FIELD DOCTOR (MANDATORY ARRIVED + EXPLICIT FINDINGS + VITALS REWRITE)
// =========================================================================

export async function submitFieldDoctorExam(params: {
  employeeId: string;
  campId: string;
  /** Ignored: the examining doctor is always the signed-in user. */
  doctorName?: string;
  /** Ignored: the examining doctor is always the signed-in user. */
  doctorId?: string;
  doctorBpSystolic?: string;
  doctorBpDiastolic?: string;
  doctorPulseBpm?: string;
  doctorSpo2?: string;
  rewriteVitals: boolean;
  vitalsRewriteReason?: string;
  entFinding: string;
  oralFinding: string;
  headNeckFinding: string;
  cvsFinding: string;
  rsFinding: string;
  abdomenFinding: string;
  cnsFinding: string;
  musculoskeletal: string;
  skinInspection: string;
  herniaHydrocele: string;
  clinicalRemarks?: string;
  /** Phase 3: tick list + notes. Must contain at least one item ("No significant history" is explicit). */
  pastHistory?: PastHistoryEntry[];
  presentComplaints?: string;
  /** Explicit "no co-morbidities" — otherwise the list below must be filled. */
  noComorbidities?: boolean;
  comorbidities?: ComorbidityEntry[];
  /** Phase 3C: findings saved while still the pre-filled template text. */
  templateFields?: string[];
}) {
  try {
    const { user } = await requireStationWrite("FIELD_DOCTOR_EXAM", params.campId);
    await assertEmployeeInCamp(user, params.employeeId, params.campId);

    const existingLock = await db
      .select({ isLocked: stationChecklist.isLocked, arrivalStatus: stationChecklist.arrivalStatus })
      .from(stationChecklist)
      .where(
        and(
          eq(stationChecklist.employeeId, params.employeeId),
          eq(stationChecklist.campId, params.campId),
          eq(stationChecklist.station, "FIELD_DOCTOR_EXAM")
        )
      )
      .limit(1);

    if (existingLock[0]?.isLocked) {
      return { success: false, isLocked: true, error: "Field Doctor entry is LOCKED. Request Camp Coordinator unlock to edit." };
    }
    if (existingLock[0]?.arrivalStatus !== "ARRIVED") {
      return { success: false, error: "Please click 'Mark As Arrived' first before saving Field Doctor exam." };
    }

    // Every finding must be explicitly entered — no default "Normal" values.
    const findings = {
      entFinding: requireText(params.entFinding, "ENT finding"),
      oralFinding: requireText(params.oralFinding, "Oral finding"),
      headNeckFinding: requireText(params.headNeckFinding, "Head & neck finding"),
      cvsFinding: requireText(params.cvsFinding, "CVS finding"),
      rsFinding: requireText(params.rsFinding, "Respiratory finding"),
      abdomenFinding: requireText(params.abdomenFinding, "Abdomen finding"),
      cnsFinding: requireText(params.cnsFinding, "CNS finding"),
      musculoskeletal: requireText(params.musculoskeletal, "Musculoskeletal finding"),
      skinInspection: requireText(params.skinInspection, "Skin inspection"),
      herniaHydrocele: requireText(params.herniaHydrocele, "Hernia / hydrocele finding"),
      clinicalRemarks: cleanText(params.clinicalRemarks),
    };
    const history = validateFieldHistory(params);
    Object.assign(findings, history, { templateFields: cleanTemplateFields("FIELD_DOCTOR_EXAM", params.templateFields) });

    const doctorName = clinicianDisplayName(user);

    const previousEmployeeVitals = (
      await db
        .select({
          nurseBpSystolic: employees.nurseBpSystolic,
          nurseBpDiastolic: employees.nurseBpDiastolic,
          nursePulseBpm: employees.nursePulseBpm,
          nurseSpo2: employees.nurseSpo2,
          doctorBpSystolic: employees.doctorBpSystolic,
          doctorBpDiastolic: employees.doctorBpDiastolic,
          doctorPulseBpm: employees.doctorPulseBpm,
          doctorSpo2: employees.doctorSpo2,
        })
        .from(employees)
        .where(eq(employees.id, params.employeeId))
        .limit(1)
    )[0];

    if (params.rewriteVitals) {
      const vitals = {
        doctorBpSystolic: optionalNumber(params.doctorBpSystolic, "BP systolic", CLINICAL_RANGES.bpSystolic),
        doctorBpDiastolic: optionalNumber(params.doctorBpDiastolic, "BP diastolic", CLINICAL_RANGES.bpDiastolic),
        doctorPulseBpm: optionalNumber(params.doctorPulseBpm, "Pulse", CLINICAL_RANGES.pulseBpm),
        doctorSpo2: optionalNumber(params.doctorSpo2, "SpO2", CLINICAL_RANGES.spo2),
      };
      // Nurse originals are kept in their own columns; only the doctor columns change.
      await db
        .update(employees)
        .set({ ...vitals, doctorVitalsRewritten: true })
        .where(eq(employees.id, params.employeeId));
      await writeAudit(user, {
        action: "FIELD_DOCTOR_VITALS_REWRITE",
        entityType: "EMPLOYEE",
        entityId: params.employeeId,
        previousState: previousEmployeeVitals,
        newState: { ...vitals, reason: cleanText(params.vitalsRewriteReason) },
      });
    }

    const previousExam = (
      await db.select().from(fieldDoctorExams).where(eq(fieldDoctorExams.employeeId, params.employeeId)).limit(1)
    )[0];

    await db
      .insert(fieldDoctorExams)
      .values({
        id: `fde_${nanoid(10)}`,
        employeeId: params.employeeId,
        campId: params.campId,
        doctorId: user.id,
        doctorName,
        ...findings,
      })
      .onConflictDoUpdate({
        target: fieldDoctorExams.employeeId,
        set: { doctorId: user.id, doctorName, ...findings, examinedAt: new Date() },
      });

    await db
      .update(stationChecklist)
      .set({ arrivalStatus: "COMPLETED", isLocked: true, completedAt: new Date(), completedBy: doctorName })
      .where(
        and(
          eq(stationChecklist.employeeId, params.employeeId),
          eq(stationChecklist.campId, params.campId),
          eq(stationChecklist.station, "FIELD_DOCTOR_EXAM")
        )
      );

    // Give the Office Doctor a readable summary — only where they have not written their own.
    const visitHistory = (
      await db
        .select({ pastHistory: employees.pastHistory, coMorbidities: employees.coMorbidities })
        .from(employees)
        .where(eq(employees.id, params.employeeId))
        .limit(1)
    )[0];
    await db
      .update(employees)
      .set({
        ...(!cleanText(visitHistory?.pastHistory) ? { pastHistory: pastHistorySummary(history.pastHistory) } : {}),
        ...(!cleanText(visitHistory?.coMorbidities)
          ? { coMorbidities: history.hasComorbidities ? comorbiditySummary(history.comorbidities) : "No co-morbidities" }
          : {}),
      })
      .where(eq(employees.id, params.employeeId));

    await writeAudit(user, {
      action: previousExam ? "FIELD_DOCTOR_EXAM_AMENDED" : "FIELD_DOCTOR_EXAM_RECORDED",
      entityType: "EMPLOYEE",
      entityId: params.employeeId,
      previousState: previousExam || null,
      newState: findings,
    });

    revalidatePath("/doctor/field");
    return { success: true };
  } catch (err: unknown) {
    return { success: false, error: toActionError(err) };
  }
}

/**
 * Field doctor history rules (owner decisions 25-11-2026): nothing is assumed — the doctor
 * must tick past history (or "No significant history"), record complaints, and either tick
 * "no co-morbidities" or list each one with medicine and duration (number + months/years).
 */
function validateFieldHistory(params: {
  pastHistory?: PastHistoryEntry[];
  presentComplaints?: string;
  noComorbidities?: boolean;
  comorbidities?: ComorbidityEntry[];
}) {
  const past = (params.pastHistory ?? [])
    .map((p) => ({ item: String(p.item || "").trim(), note: cleanText(p.note) ?? undefined }))
    .filter((p) => p.item);
  if (past.length === 0) throw new ValidationError("Record past history (or tick 'No significant history').");
  if (past.some((p) => p.item === PAST_HISTORY_NONE) && past.length > 1) {
    throw new ValidationError("'No significant history' cannot be combined with other past history items.");
  }
  const needsNote = past.find((p) => p.item !== PAST_HISTORY_NONE && !p.note);
  if (needsNote) throw new ValidationError(`Add a short note for past history: ${needsNote.item}.`);

  const presentComplaints = requireText(params.presentComplaints, "Present complaints (or 'No complaints')");

  const list = (params.comorbidities ?? []).map((c) => ({
    name: String(c.name || "").trim(),
    medicine: String(c.medicine || "").trim(),
    durationValue: Number(c.durationValue),
    durationUnit: c.durationUnit,
  }));
  if (params.noComorbidities && list.length) {
    throw new ValidationError("Either tick 'No co-morbidities' or list them, not both.");
  }
  if (!params.noComorbidities && list.length === 0) {
    throw new ValidationError("Record co-morbidities (or tick 'No co-morbidities').");
  }
  for (const c of list) {
    if (!c.name || c.name.toLowerCase() === "other") throw new ValidationError("Name every co-morbidity (write the condition for 'Other').");
    if (!c.medicine) throw new ValidationError(`Enter the medicine for ${c.name} (write 'Not on medication' if none).`);
    if (!Number.isFinite(c.durationValue) || c.durationValue <= 0 || c.durationValue > 100) {
      throw new ValidationError(`Enter how long ${c.name} has been present.`);
    }
    if (c.durationUnit !== "months" && c.durationUnit !== "years") throw new ValidationError("Duration must be in months or years.");
  }

  return {
    pastHistory: past,
    presentComplaints,
    comorbidities: list as ComorbidityEntry[],
    hasComorbidities: list.length > 0,
  };
}

// NOTE (Phase 1): unused `submitDiagnosticStationMedia` removed (it bypassed arrival/lock rules).
// Diagnostic results are saved via saveDiagnosticResult in diagnostic-actions.ts.

// =========================================================================
// 6. OFFICE DOCTOR — FINAL FITNESS DETERMINATION
// =========================================================================

const FITNESS_VALUES = ["FIT", "FIT_WITH_CONDITION", "UNFIT", "TEMPORARILY_UNFIT_FOLLOW_UP"] as const;

async function previousSerial(employeeId: string): Promise<string | null> {
  const r = (await db.select({ s: doctorReviews.serialNo }).from(doctorReviews).where(eq(doctorReviews.employeeId, employeeId)).limit(1))[0];
  return r?.s ?? null;
}

export async function submitOfficeDoctorReview(params: {
  employeeId: string;
  campId: string;
  /** Ignored: identity comes from the signed-in doctor's account. */
  officeDoctorName?: string;
  /** Ignored: registration number comes from the signed-in doctor's account. */
  officeDoctorRegNo?: string;
  /** Ignored: identity comes from the signed-in doctor's account. */
  officeDoctorId?: string;
  vitalsRemark?: string;
  labRemark?: string;
  xrayRemark?: string;
  pftRemark?: string;
  audioRemark?: string;
  /** Phase 3C: remarks signed while still the pre-filled template text. */
  templateFields?: string[];
  fieldDoctorExamRemark?: string;
  fitnessStatus: (typeof FITNESS_VALUES)[number];
  followUpDate?: string;
  adviceSummary?: string;
  doctorSignatureUrl?: string;
}) {
  try {
    const { user } = await requireStationWrite("OFFICE_DOCTOR_REVIEW", params.campId);
    await assertEmployeeInCamp(user, params.employeeId, params.campId);

    if (!user.registrationNumber) {
      throw new ValidationError(
        "Your account has no medical registration number. An administrator must add it under Staff & Security before you can sign fitness certificates."
      );
    }
    if (!FITNESS_VALUES.includes(params.fitnessStatus)) {
      throw new ValidationError("Select a fitness determination.");
    }
    const advice = cleanText(params.adviceSummary);
    if (params.fitnessStatus !== "FIT" && !advice) {
      return {
        success: false,
        error: "Remark / Reason is mandatory when selecting Fit with Condition, Follow Up, or Unfit.",
      };
    }
    if (params.fitnessStatus === "TEMPORARILY_UNFIT_FOLLOW_UP" && !params.followUpDate) {
      throw new ValidationError("A follow-up date is required for Temporarily Unfit.");
    }
    // Phase 3A: every report file must be attached before the final sign-off.
    // Specialist sign-off (27-11-2026): required specialists must sign before the final sign-off.
    const pendingSpecialist = await pendingSpecialistStations(params.employeeId, params.campId);
    if (pendingSpecialist.length) {
      const labelOf = await stationLabeller();
      throw new ValidationError(
        `Waiting for specialist sign-off: ${pendingSpecialist.map((s) => labelOf(s)).join(", ")}. You can sign once the specialist has signed.`
      );
    }
    const pendingReports = await pendingReportStations(params.employeeId, params.campId);
    if (pendingReports.length) {
      throw new ValidationError(
        `Report(s) still pending: ${pendingReports.map((s) => s.replace(/_/g, " ")).join(", ")}. Attach them at the desk before signing.`
      );
    }

    const doctorName = clinicianDisplayName(user);
    const doctorRegNo = user.registrationCouncil
      ? `${user.registrationNumber} (${user.registrationCouncil})`
      : user.registrationNumber;

    // Certificate dates (fixed at sign-off): examined at the camp on the check-in day (else the
    // field exam day), valid for the employee's own months or the client's default.
    const cert = (
      await db
        .select({
          checkedInAt: employees.checkedInAt,
          ownMonths: employees.validityMonths,
          clientMonths: clients.defaultValidityMonths,
          clientCode: clients.code,
          examinedAt: fieldDoctorExams.examinedAt,
        })
        .from(employees)
        .innerJoin(clients, eq(employees.clientId, clients.id))
        .leftJoin(fieldDoctorExams, eq(fieldDoctorExams.employeeId, employees.id))
        .where(eq(employees.id, params.employeeId))
        .limit(1)
    )[0];
    // Saved signature (owner decision 26-11-2026); a signature drawn on the page is still accepted.
    // Only a Super-Admin-APPROVED saved signature can sign (27-11-2026); no per-report drawings.
    const sig = (
      await db.select({ id: users.signatureFileId, pending: users.pendingSignatureFileId }).from(users).where(eq(users.id, user.id)).limit(1)
    )[0];
    const savedSignature = sig?.id ?? null;
    if (!savedSignature) {
      throw new ValidationError(
        sig?.pending
          ? "Your signature is waiting for Super Admin approval. You can sign once it is approved."
          : "Save your signature first ('My signature'); it needs Super Admin approval before you can sign."
      );
    }
    const examinationDate = indiaDate(cert?.checkedInAt ?? cert?.examinedAt ?? new Date());
    const validityMonths = cert?.ownMonths ?? cert?.clientMonths ?? 12;

    // Summary serial: exam date / client code / running number for that client and day.
    // Kept unchanged when a reopened report is signed again.
    // Next number = highest used for that client and day + 1 (count + 1 gave the same number to two doctors
    // signing at the same moment – load test 02-12-2026); a clash on save takes the next number (see below).
    const keptSerial = await previousSerial(params.employeeId);
    const serialPrefix = `${examinationDate.replace(/-/g, "/")}/${(cert?.clientCode || "VY").toUpperCase()}/`;
    const nextSerial = async () => {
      const max = (
        await db
          // the running number = the last part after the final "/" (client codes contain no "/")
          .select({ n: sql<number>`coalesce(max(nullif(regexp_replace(regexp_replace(${doctorReviews.serialNo}, '^.*/', ''), '[^0-9]', '', 'g'), '')::int), 0)::int` })
          .from(doctorReviews)
          .where(sql`${doctorReviews.serialNo} like ${serialPrefix + "%"}`)
      )[0]?.n ?? 0;
      return `${serialPrefix}${String(max + 1).padStart(3, "0")}`;
    };
    let serial = keptSerial ?? (await nextSerial());

    const reviewValues = {
      serialNo: serial,
      examinationDate,
      validityMonths,
      validTill: validTill(examinationDate, validityMonths),
      doctorId: user.id,
      doctorName,
      doctorRegNo,
      vitalsRemark: cleanText(params.vitalsRemark),
      labRemark: cleanText(params.labRemark),
      xrayRemark: cleanText(params.xrayRemark),
      pftRemark: cleanText(params.pftRemark),
      audioRemark: cleanText(params.audioRemark),
      fieldDoctorExamRemark: cleanText(params.fieldDoctorExamRemark),
      templateFields: cleanTemplateFields("OFFICE_DOCTOR_REVIEW", params.templateFields),
      fitnessStatus: params.fitnessStatus,
      followUpDate: params.fitnessStatus === "TEMPORARILY_UNFIT_FOLLOW_UP" ? params.followUpDate || null : null,
      clinicalNotes: advice,
      recommendations: advice,
      // TODO(Phase 3/4): signature image to object storage + versioned signed report.
      doctorSignatureUrl: null,
      signatureFileId: savedSignature,
      isSigned: true,
      // Database clock (not the app server's) so it compares reliably with audit timestamps.
      signedAt: sql`now()`,
    };

    // TODO(Phase 5): versioned reviews table. Until then the complete previous signed review
    // is preserved in the audit log before it is replaced.
    const previousReview = (
      await db.select().from(doctorReviews).where(eq(doctorReviews.employeeId, params.employeeId)).limit(1)
    )[0];

    // A signed report cannot be silently re-signed: a Super Admin must reopen it first.
    if (previousReview?.isSigned && !(await isSignedReportReopenedSince(params.employeeId, previousReview.signedAt))) {
      throw new ValidationError(SIGNED_REPORT_LOCKED_MESSAGE);
    }

    for (let attempt = 1; ; attempt++) {
      try {
        await db
          .insert(doctorReviews)
          .values({ id: `odr_${nanoid(10)}`, employeeId: params.employeeId, campId: params.campId, ...reviewValues })
          .onConflictDoUpdate({ target: doctorReviews.employeeId, set: { ...reviewValues, campId: params.campId } });
        break;
      } catch (err) {
        // Another doctor took this serial number a moment ago: take the next free one (never for a kept serial).
        if (keptSerial || attempt >= 6 || !isUniqueViolation(err) || !/serial/i.test(String((err as { constraint?: string; cause?: { constraint?: string } }).constraint ?? (err as { cause?: { constraint?: string } }).cause?.constraint ?? err))) throw err;
        serial = await nextSerial();
        reviewValues.serialNo = serial;
      }
    }

    await db
      .update(stationChecklist)
      .set({ arrivalStatus: "COMPLETED", isLocked: true, completedAt: new Date(), completedBy: doctorName })
      .where(
        and(
          eq(stationChecklist.employeeId, params.employeeId),
          eq(stationChecklist.campId, params.campId),
          eq(stationChecklist.station, "OFFICE_DOCTOR_REVIEW")
        )
      );

    const { doctorSignatureUrl: _sig, signedAt: _at, ...auditNew } = reviewValues;
    void _sig;
    void _at;
    await writeAudit(user, {
      action: previousReview ? "FITNESS_REVIEW_AMENDED" : "FITNESS_REVIEW_SIGNED",
      entityType: "EMPLOYEE",
      entityId: params.employeeId,
      previousState: previousReview ? { ...previousReview, doctorSignatureUrl: previousReview.doctorSignatureUrl ? "[signature image]" : null } : null,
      newState: { ...auditNew, hasSignature: Boolean(params.doctorSignatureUrl) },
    });

    revalidatePath("/doctor/office");
    revalidatePath("/mrd");
    return { success: true, doctorName, doctorRegNo };
  } catch (err: unknown) {
    return { success: false, error: toActionError(err) };
  }
}

// =========================================================================
// 7. CAMP COORDINATOR: CORRECTION REQUESTS & EDIT UNLOCK
// =========================================================================

export async function requestCorrectionUnlock(params: {
  campId: string;
  employeeId: string;
  station: StationType;
  reason: string;
}) {
  try {
    const station = await assertStation(params.station);
    const { user } = await requireStationWrite(station, params.campId);
    await assertEmployeeInCamp(user, params.employeeId, params.campId);
    const reason = requireText(params.reason, "Reason");

    const id = `req_${nanoid(10)}`;
    await db.insert(correctionRequests).values({
      id,
      campId: params.campId,
      employeeId: params.employeeId,
      station,
      requestedBy: user.name,
      requestedByRole: user.role,
      reason,
      status: "PENDING",
    });

    await writeAudit(user, {
      action: "CORRECTION_UNLOCK_REQUESTED",
      entityType: "CORRECTION_REQUEST",
      entityId: id,
      newState: { employeeId: params.employeeId, station, reason },
    });

    revalidatePath("/coordinator");
    return { success: true };
  } catch (err: unknown) {
    return { success: false, error: toActionError(err) };
  }
}

export async function getCorrectionRequests(campId?: string) {
  try {
    const user = await requireUser(OVERSIGHT_READ_ROLES);
    if (campId) await assertCampAccess(user, campId);
    const query = db
      .select({
        id: correctionRequests.id,
        campId: correctionRequests.campId,
        employeeId: correctionRequests.employeeId,
        employeeName: employees.fullName,
        uhid: employees.uhid,
        empCode: employees.empCode,
        station: correctionRequests.station,
        requestedBy: correctionRequests.requestedBy,
        requestedByRole: correctionRequests.requestedByRole,
        reason: correctionRequests.reason,
        status: correctionRequests.status,
        resolvedBy: correctionRequests.resolvedBy,
        resolutionNote: correctionRequests.resolutionNote,
        createdAt: correctionRequests.createdAt,
        resolvedAt: correctionRequests.resolvedAt,
      })
      .from(correctionRequests)
      .innerJoin(employees, eq(correctionRequests.employeeId, employees.id))
      .orderBy(desc(correctionRequests.createdAt))
      .limit(500);

    if (campId) return await query.where(eq(correctionRequests.campId, campId));
    return await query;
  } catch (err: unknown) {
    console.error("getCorrectionRequests error:", err);
    return [];
  }
}

export async function resolveCorrectionRequest(params: {
  requestId: string;
  action: "APPROVE" | "REJECT";
  resolutionNote?: string;
}) {
  try {
    // Owner decision: Camp Coordinator + Super Admin approve unlocks (not Admin);
    // signed doctor reports: Super Admin only.
    const user = await requireUser(UNLOCK_APPROVER_ROLES);
    if (params.action !== "APPROVE" && params.action !== "REJECT") throw new ValidationError("Invalid action.");

    const req = (await db.select().from(correctionRequests).where(eq(correctionRequests.id, params.requestId)).limit(1))[0];
    if (!req) return { success: false, error: "Request not found." };
    await assertCampAccess(user, req.campId);
    if (req.status !== "PENDING") return { success: false, error: `This request was already ${req.status.toLowerCase()}.` };
    if (!canApproveUnlock(user.role, req.station)) {
      return { success: false, error: "Only a Super Admin can reopen a signed doctor report." };
    }

    if (params.action === "APPROVE" && SIGNED_STATIONS.includes(req.station)) {
      await recordSignedReportReopened(user, {
        employeeId: req.employeeId,
        campId: req.campId,
        station: req.station,
        reason: `${req.reason}${params.resolutionNote ? ` | Approval note: ${params.resolutionNote}` : ""}`,
        via: `correction_request:${req.id}`,
      });
    }

    if (params.action === "APPROVE") {
      await db
        .update(stationChecklist)
        // Unlocking reopens the entry for correction (a COMPLETED entry could not be re-saved before).
        .set({ isLocked: false, arrivalStatus: "ARRIVED", completedAt: null })
        .where(
          and(
            eq(stationChecklist.employeeId, req.employeeId),
            eq(stationChecklist.campId, req.campId),
            eq(stationChecklist.station, req.station)
          )
        );

      if (req.station === "PHLEBOTOMY") {
        await db.update(employees).set({ barcodeLocked: false }).where(eq(employees.id, req.employeeId));
      }
    }

    await db
      .update(correctionRequests)
      .set({
        status: params.action === "APPROVE" ? "APPROVED" : "REJECTED",
        resolvedBy: user.name,
        resolutionNote: cleanText(params.resolutionNote),
        resolvedAt: new Date(),
      })
      .where(eq(correctionRequests.id, params.requestId));

    await writeAudit(user, {
      action: `COORDINATOR_${params.action}_UNLOCK`,
      entityType: "STATION_CHECKLIST",
      entityId: `${req.employeeId}:${req.station}`,
      previousState: { status: req.status },
      newState: { requestId: req.id, reason: req.reason, resolutionNote: cleanText(params.resolutionNote) },
    });

    revalidatePath("/coordinator");
    revalidatePath("/nurse");
    revalidatePath("/phlebotomy");
    revalidatePath("/doctor/field");
    return { success: true };
  } catch (err: unknown) {
    return { success: false, error: toActionError(err) };
  }
}

// =========================================================================
// 8. PHLEBOTOMY & HANDOVER EXCEL EXPORT (DDMMYYYY, HHMMSS)
// =========================================================================

export async function getPhlebotomyExportRoster(campId: string, carriedOnly: boolean = false) {
  try {
    await requireStationRead("PHLEBOTOMY", campId);
    const campRecord = await db
      .select({ campName: camps.name, clientName: clients.name })
      .from(camps)
      .innerJoin(clients, eq(camps.clientId, clients.id))
      .where(eq(camps.id, campId))
      .limit(1);

    const clientName = campRecord[0]?.clientName || "Corporate Client";
    const campName = campRecord[0]?.campName || "Camp";

    const rows = await db
      .select({
        id: employees.id,
        uhid: employees.uhid,
        empCode: employees.empCode,
        fullName: employees.fullName,
        age: employees.age,
        gender: employees.gender,
        phone: employees.phone,
        agencyName: agencies.name,
        labKitBarcode: employees.labKitBarcode,
        bloodCollected: employees.bloodCollected,
        urineCollected: employees.urineCollected,
        specialContainerRequired: employees.specialContainerRequired,
        specialContainerName: employees.specialContainerName,
        specialContainerCollected: employees.specialContainerCollected,
        samplesCollectedAt: employees.samplesCollectedAt,
        handoverVerified: employees.handoverVerified,
        handoverBatchNumber: employees.handoverBatchNumber,
        handoverRiderName: employees.handoverRiderName,
        handoverPhleboName: employees.handoverPhleboName,
        handoverVerifiedAt: employees.handoverVerifiedAt,
      })
      .from(employees)
      .leftJoin(agencies, eq(employees.agencyId, agencies.id))
      .where(eq(employees.campId, campId))
      .orderBy(employees.uhid);

    const filteredRows = carriedOnly
      ? rows.filter((r) => r.bloodCollected || r.urineCollected || r.specialContainerCollected || r.handoverVerified)
      : rows;

    return {
      clientName,
      campName,
      employees: filteredRows.map((r, index) => {
        const parts: string[] = [];
        if (r.bloodCollected) parts.push("Blood");
        if (r.urineCollected) parts.push("Urine");
        if (r.specialContainerCollected) parts.push(r.specialContainerName || "Special Tube");
        const sampleType = parts.length > 0 ? parts.join(" + ") : "Pending";

        return {
          srNo: index + 1,
          employeeName: r.fullName,
          age: r.age ?? "Not recorded",
          sex: r.gender || "Not recorded",
          contactNo: r.phone || "N/A",
          agencyName: r.agencyName || "Direct Payroll",
          clientName,
          uhid: r.uhid,
          barcodeDetails: r.labKitBarcode || "NOT_SCANNED",
          sampleType,
          bloodStatus: r.bloodCollected ? "Collected" : "Pending",
          urineStatus: r.urineCollected ? "Collected" : "Pending",
          specialTubeStatus: r.specialContainerRequired
            ? r.specialContainerCollected
              ? `Collected (${r.specialContainerName || "Special"})`
              : `Pending (${r.specialContainerName || "Special"})`
            : "N/A",
          collectedTimestamp: formatDDMMYYYY_HHMMSS(r.samplesCollectedAt),
          handoverStatus: r.handoverVerified ? `Batch #${r.handoverBatchNumber} Verified` : "Not Handed Over",
          riderName: r.handoverRiderName || "-",
          phleboName: r.handoverPhleboName || "-",
          handoverTimestamp: formatDDMMYYYY_HHMMSS(r.handoverVerifiedAt),
        };
      }),
    };
  } catch (err: unknown) {
    console.error("Phlebo export error:", err);
    return null;
  }
}

// =========================================================================
// 9. COORDINATOR LOOKUP & DIRECT OVERRIDE
// =========================================================================

export async function lookupEmployeeForCoordinator(campId: string, query: string) {
  try {
    const user = await requireUser(COORDINATOR_ROLES);
    await assertCampAccess(user, campId);
    const clean = String(query || "").trim().toUpperCase();
    if (!clean) return null;
    const empRows = await db
      .select({
        id: employees.id,
        uhid: employees.uhid,
        empCode: employees.empCode,
        fullName: employees.fullName,
        assignedServiceIds: employees.assignedServiceIds,
        barcodeLocked: employees.barcodeLocked,
      })
      .from(employees)
      .where(and(eq(employees.campId, campId), sql`(${employees.uhid} = ${clean} OR ${employees.empCode} = ${clean})`))
      .limit(1);

    if (empRows.length === 0) return null;
    const emp = empRows[0];

    const [checklists, allServices] = await Promise.all([
      db
        .select({
          station: stationChecklist.station,
          arrivalStatus: stationChecklist.arrivalStatus,
          isLocked: stationChecklist.isLocked,
        })
        .from(stationChecklist)
        .where(and(eq(stationChecklist.employeeId, emp.id), eq(stationChecklist.campId, campId))),
      db.select().from(services).where(eq(services.isActive, true)),
    ]);

    return { employee: emp, checklists, services: allServices };
  } catch {
    return null;
  }
}

export async function coordinatorDirectTestOverride(params: {
  campId: string;
  employeeId: string;
  serviceId?: string;
  unlockStation?: StationType;
  /** Required when unlocking: why the saved entry must be changed. */
  reason?: string;
}) {
  try {
    // Owner decision: Camp Coordinator + Super Admin only (not Admin).
    const user = await requireUser(UNLOCK_APPROVER_ROLES);
    await assertEmployeeInCamp(user, params.employeeId, params.campId);

    let unlockReason: string | null = null;
    if (params.unlockStation) {
      const station = await assertStation(params.unlockStation);
      if (!canApproveUnlock(user.role, station)) {
        return { success: false, error: "Only a Super Admin can reopen a signed doctor report." };
      }
      unlockReason = requireText(params.reason, "Reason for unlocking");
    }

    let previousServiceIds: string[] | null = null;
    if (params.serviceId) {
      // 0026: same rules as every other test change (keeps the person's existing tests – the old code replaced
      // a default package with just this one test), logged; an extra when the client did not plan it.
      const before = (await db.select({ a: employees.assignedServiceIds }).from(employees).where(eq(employees.id, params.employeeId)).limit(1))[0];
      previousServiceIds = before?.a ?? null;
      await applyVisitTestChange(user, {
        employeeId: params.employeeId,
        campId: params.campId,
        serviceId: params.serviceId,
        action: "ADD",
        reason: cleanText(params.reason) || "Direct test override",
        source: user.role === "SUPER_ADMIN" ? "SUPER_ADMIN" : "COORDINATOR",
      });
    }

    if (params.unlockStation) {
      const station = await assertStation(params.unlockStation);
      await db
        .update(stationChecklist)
        // Unlocking reopens the entry for correction (a COMPLETED entry could not be re-saved before).
        .set({ isLocked: false, arrivalStatus: "ARRIVED", completedAt: null })
        .where(
          and(
            eq(stationChecklist.employeeId, params.employeeId),
            eq(stationChecklist.campId, params.campId),
            eq(stationChecklist.station, station)
          )
        );
      if (station === "PHLEBOTOMY") {
        await db.update(employees).set({ barcodeLocked: false }).where(eq(employees.id, params.employeeId));
      }
      if (SIGNED_STATIONS.includes(station)) {
        await recordSignedReportReopened(user, {
          employeeId: params.employeeId,
          campId: params.campId,
          station,
          reason: unlockReason!,
          via: "direct_override",
        });
      }
    }

    await writeAudit(user, {
      action: "HIGH_MGMT_DIRECT_TEST_OVERRIDE",
      entityType: "EMPLOYEE",
      entityId: params.employeeId,
      previousState: previousServiceIds ? { assignedServiceIds: previousServiceIds } : null,
      newState: params,
    });

    revalidatePath("/coordinator");
    revalidatePath("/diagnostics");
    revalidatePath("/lab");
    return { success: true };
  } catch (err: unknown) {
    if (err instanceof AuthError) return { success: false, error: err.message };
    return { success: false, error: toActionError(err) };
  }
}

// =========================================================================
// Standard clinical lists (past history items, co-morbidities) — editable later by Super Admin
// =========================================================================

export async function getClinicalLists() {
  await requireUser();
  // Edited by Super Admin in Lists & Content (older list keys are read as a fallback).
  const content = await loadCms();
  return { pastHistory: content.pastHistory, comorbidities: content.comorbidities };
}
