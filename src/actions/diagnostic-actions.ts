// src/actions/diagnostic-actions.ts
"use server";

import { db } from "@/db";
import {
  employees,
  agencies,
  camps,
  clientPackages,
  stationChecklist,
  diagnosticRecords,
  fieldDoctorExams,
  doctorReviews,
  services,
  labParameterAliases,
  stationTypeEnum,
} from "@/db/schema";
import { eq, and, desc, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { nanoid } from "nanoid";
import {
  assertCampAccess,
  assertEmployeeAccess,
  assertEmployeeInCamp,
  getCurrentUser,
  requireStationRead,
  requireStationWrite,
  requireUser,
} from "@/lib/authz";
import { writeAudit } from "@/lib/audit";
import {
  ADMIN_ROLES,
  COORDINATOR_ROLES,
  DOCTOR_ROLES,
  MRD_READ_ROLES,
  OVERSIGHT_READ_ROLES,
  SIGNING_DOCTOR_ROLES,
  type Station,
} from "@/lib/policy";
import { CLINICAL_RANGES, ValidationError, cleanText, optionalNumber, toActionError } from "@/lib/action-errors";

function assertStation(station: string): Station {
  if (!stationTypeEnum.enumValues.includes(station as Station)) throw new ValidationError("Invalid station.");
  return station as Station;
}

// Fallback dictionary shown only when the DB alias table is empty (reference only; editable by admins).
const DEFAULT_LAB_ALIASES = [
  { canonicalKey: "hb", displayLabel: "Hemoglobin (Hb)", unit: "g/dL", normalMin: "12", normalMax: "16", normalText: "", aliases: ["HAEMOGLOBIN (HB)", "HEMOGLOBIN", "HAEMOGLOBIN", "HB"] },
  { canonicalKey: "wbc", displayLabel: "WBC / TLC", unit: "10^3/uL", normalMin: "4.0", normalMax: "10.0", normalText: "", aliases: ["TOTAL LEUCOCYTE COUNT (TLC)", "TOTAL LEUCOCYTE COUNT", "WBC", "TLC", "WHITE BLOOD CELL"] },
  { canonicalKey: "platelets", displayLabel: "Platelets", unit: "10^3/µl", normalMin: "150", normalMax: "410", normalText: "", aliases: ["PLATELET COUNT(PLT)", "PLATELET COUNT", "PLATELETS", "PLATELET", "PLT"] },
  { canonicalKey: "esr", displayLabel: "ESR", unit: "mm/hr", normalMin: "0", normalMax: "12", normalText: "", aliases: ["ERYTHROCYTE SEDIMENTATION RATE", "ESR"] },
  { canonicalKey: "sgpt", displayLabel: "SGPT / ALT", unit: "U/L", normalMin: "3", normalMax: "35", normalText: "", aliases: ["ALANINE AMINOTRANSFERASE (ALT/SGPT)", "ALT (SGPT) SERUM", "ALT (SGPT)", "SGPT", "ALT"] },
  { canonicalKey: "creatinine", displayLabel: "S. Creatinine", unit: "mg/dl", normalMin: "0.3", normalMax: "1.2", normalText: "", aliases: ["SERUM CREATININE", "S. CREATININE", "S.CREAT", "CREATININE"] },
  { canonicalKey: "rbs", displayLabel: "RBS / FBS (Blood Sugar)", unit: "mg/dl", normalMin: "70", normalMax: "140", normalText: "", aliases: ["GLUCOSE, FASTING", "FASTING BLOOD SUGAR", "RANDOM BLOOD SUGAR", "BLOOD GLUCOSE RANDOM", "RBS", "FBS"] },
  { canonicalKey: "hba1c", displayLabel: "HbA1c", unit: "%", normalMin: "4.2", normalMax: "5.7", normalText: "", aliases: ["HBA1C (GLYCOSYLATED HEMOGLOBIN)", "GLYCOSYLATED HEMOGLOBIN", "HBA1C"] },
  { canonicalKey: "widal", displayLabel: "Widal Profile", unit: "", normalMin: "", normalMax: "", normalText: "Negative", aliases: ["WIDAL PROFILE", "WIDAL TEST", "WIDAL"] },
  { canonicalKey: "bloodGroup", displayLabel: "Blood Group", unit: "", normalMin: "", normalMax: "", normalText: "", aliases: ["BLOOD GROUP", "ABO GROUP", "BLOOD TYPE"] },
  { canonicalKey: "urineRm", displayLabel: "Urine R/M", unit: "", normalMin: "", normalMax: "", normalText: "Normal", aliases: ["URINE ROUTINE", "URINE R/M", "PUS CELLS"] },
];

export async function getLabParameterAliases() {
  try {
    await requireUser();
    const rows = await db.select().from(labParameterAliases).orderBy(labParameterAliases.displayLabel);
    if (rows.length === 0) return DEFAULT_LAB_ALIASES;
    return rows;
  } catch {
    return [];
  }
}

export async function saveLabParameterAlias(params: {
  canonicalKey: string;
  displayLabel: string;
  unit?: string;
  normalMin?: string;
  normalMax?: string;
  normalText?: string;
  aliases: string[];
}) {
  try {
    const actor = await requireUser(ADMIN_ROLES);
    const cleanKey = String(params.canonicalKey || "").trim();
    const displayLabel = String(params.displayLabel || "").trim();
    if (!cleanKey || !displayLabel) throw new ValidationError("Parameter key and display label are required.");
    const cleanAliases = Array.from(
      new Set((params.aliases || []).map((a) => String(a).trim().toUpperCase()).filter(Boolean))
    );
    const previous = (
      await db.select().from(labParameterAliases).where(eq(labParameterAliases.canonicalKey, cleanKey)).limit(1)
    )[0];

    const values = {
      displayLabel,
      unit: cleanText(params.unit),
      normalMin: cleanText(params.normalMin),
      normalMax: cleanText(params.normalMax),
      normalText: cleanText(params.normalText),
      aliases: cleanAliases,
      updatedAt: new Date(),
    };

    await db
      .insert(labParameterAliases)
      .values({ id: `alias_${nanoid(8)}`, canonicalKey: cleanKey, ...values })
      .onConflictDoUpdate({ target: labParameterAliases.canonicalKey, set: values });

    await writeAudit(actor, {
      action: previous ? "LAB_ALIAS_UPDATED" : "LAB_ALIAS_CREATED",
      entityType: "LAB_PARAMETER_ALIAS",
      entityId: cleanKey,
      previousState: previous || null,
      newState: values,
    });

    revalidatePath("/admin/services");
    revalidatePath("/lab");
    revalidatePath("/doctor/office");
    return { success: true };
  } catch (err: unknown) {
    return { success: false, error: toActionError(err) };
  }
}

// UI hint only. Fails CLOSED (previously returned SUPER_ADMIN on any error).
// Station restrictions are enforced server-side in requireStationWrite().
export async function getDiagnosticTechnicianScope() {
  try {
    const user = await getCurrentUser();
    if (!user) return { role: "GUEST", assignedStation: null };
    return { role: user.role, assignedStation: user.assignedStation };
  } catch {
    return { role: "GUEST", assignedStation: null };
  }
}

export async function getStationQueue(campId: string, station: (typeof stationTypeEnum.enumValues)[number]) {
  try {
    await requireStationRead(assertStation(station), campId);
    return await db
      .select({
        employeeId: employees.id,
        uhid: employees.uhid,
        empCode: employees.empCode,
        fullName: employees.fullName,
        age: employees.age,
        gender: employees.gender,
        department: employees.department,
        heightCm: employees.heightCm,
        weightKg: employees.weightKg,
        bmi: employees.bmi,
        labKitBarcode: employees.labKitBarcode,
        bloodCollected: employees.bloodCollected,
        urineCollected: employees.urineCollected,
        agencyId: employees.agencyId,
        agencyName: agencies.name,
        checklistStatus: stationChecklist.status,
        arrivalStatus: stationChecklist.arrivalStatus,
        isLocked: stationChecklist.isLocked,
      })
      .from(stationChecklist)
      .innerJoin(employees, eq(stationChecklist.employeeId, employees.id))
      .leftJoin(agencies, eq(employees.agencyId, agencies.id))
      .where(and(eq(stationChecklist.campId, campId), eq(stationChecklist.station, station)))
      .orderBy(stationChecklist.arrivalStatus, employees.uhid);
  } catch (err: unknown) {
    console.error("Error fetching station queue:", err);
    return [];
  }
}

export async function markDiagnosticArrived(
  employeeId: string,
  campId: string,
  station: (typeof stationTypeEnum.enumValues)[number]
) {
  try {
    const stn = assertStation(station);
    const { user } = await requireStationWrite(stn, campId);
    await assertEmployeeInCamp(user, employeeId, campId);

    const existing = await db
      .select({ id: stationChecklist.id, arrivalStatus: stationChecklist.arrivalStatus })
      .from(stationChecklist)
      .where(
        and(eq(stationChecklist.employeeId, employeeId), eq(stationChecklist.campId, campId), eq(stationChecklist.station, stn))
      )
      .limit(1);

    if (existing.length === 0) {
      await db.insert(stationChecklist).values({
        id: `chk_${nanoid(10)}`,
        employeeId,
        campId,
        station: stn,
        arrivalStatus: "ARRIVED",
        arrivedAt: new Date(),
        isLocked: false,
      });
      revalidatePath("/diagnostics");
      revalidatePath("/lab");
      return { success: true, arrivalStatus: "ARRIVED" as const };
    }

    const current = existing[0].arrivalStatus;
    // A completed station is not silently reopened by a toggle.
    if (current === "COMPLETED") return { success: true, arrivalStatus: "COMPLETED" as const };
    const nextStatus = current === "ARRIVED" ? "PENDING" : "ARRIVED";

    await db
      .update(stationChecklist)
      .set({ arrivalStatus: nextStatus, arrivedAt: nextStatus === "ARRIVED" ? new Date() : null })
      .where(eq(stationChecklist.id, existing[0].id));

    revalidatePath("/diagnostics");
    revalidatePath("/lab");
    return { success: true, arrivalStatus: nextStatus };
  } catch (err: unknown) {
    return { success: false, error: toActionError(err) };
  }
}

export async function lookupEmployeeByBarcode(campId: string, barcodeOrUhid: string) {
  try {
    const user = await requireUser([
      ...COORDINATOR_ROLES,
      "DIAGNOSTIC_TECHNICIAN",
      "LAB_TECHNICIAN",
      "NURSE",
      ...DOCTOR_ROLES,
    ]);
    await assertCampAccess(user, campId);
    const cleanQuery = String(barcodeOrUhid || "").trim().toUpperCase();
    if (!cleanQuery) return null;
    const emp = await db
      .select({
        id: employees.id,
        uhid: employees.uhid,
        empCode: employees.empCode,
        fullName: employees.fullName,
        age: employees.age,
        gender: employees.gender,
        department: employees.department,
        heightCm: employees.heightCm,
        weightKg: employees.weightKg,
        bmi: employees.bmi,
        photoUrl: employees.photoUrl,
        agencyName: agencies.name,
      })
      .from(employees)
      .leftJoin(agencies, eq(employees.agencyId, agencies.id))
      .where(
        and(
          eq(employees.campId, campId),
          sql`(${employees.uhid} = ${cleanQuery} OR ${employees.barcode} = ${cleanQuery} OR ${employees.empCode} = ${cleanQuery} OR ${employees.labKitBarcode} = ${cleanQuery})`
        )
      )
      .limit(1);

    return emp[0] || null;
  } catch {
    return null;
  }
}

export async function saveDiagnosticResult(params: {
  employeeId: string;
  campId: string;
  station: (typeof stationTypeEnum.enumValues)[number];
  serviceCode: string;
  structuredData?: Record<string, unknown>;
  findingsSummary: string;
  isAbnormal?: boolean;
  identityMismatch?: boolean;
  identityMismatchNote?: string;
  attachmentUrls?: string[];
  capturedAfterCamp?: boolean;
  extractedViaOcr?: boolean;
  /** Ignored: the author is always the signed-in user. */
  enteredBy?: string;
}) {
  try {
    const station = assertStation(params.station);
    const { user } = await requireStationWrite(station, params.campId);
    await assertEmployeeInCamp(user, params.employeeId, params.campId);

    const lockCheck = await db
      .select({ isLocked: stationChecklist.isLocked, arrivalStatus: stationChecklist.arrivalStatus })
      .from(stationChecklist)
      .where(
        and(
          eq(stationChecklist.employeeId, params.employeeId),
          eq(stationChecklist.campId, params.campId),
          eq(stationChecklist.station, station)
        )
      )
      .limit(1);

    if (lockCheck[0]?.isLocked) {
      return { success: false, error: "Entry is LOCKED. Request Camp Coordinator approval to rewrite." };
    }
    if (lockCheck.length === 0 || lockCheck[0].arrivalStatus !== "ARRIVED") {
      return { success: false, error: "Mandatory: Click 'Mark As Arrived' first before saving." };
    }

    const serviceRecord = await db
      .select({ id: services.id })
      .from(services)
      .where(eq(services.code, params.serviceCode))
      .limit(1);

    // Phase 1: never invent a dangling service id; store NULL when the code is not catalogued.
    const serviceId = serviceRecord[0]?.id || null;
    const recordId = `diag_${nanoid(10)}`;

    // New results are appended (a correction after unlock adds a new row; earlier rows are kept).
    await db.insert(diagnosticRecords).values({
      id: recordId,
      employeeId: params.employeeId,
      campId: params.campId,
      serviceId,
      serviceCode: params.serviceCode,
      station,
      structuredData: params.structuredData || {},
      findingsSummary: String(params.findingsSummary || "").trim(),
      isAbnormal: params.isAbnormal || false,
      identityMismatch: params.identityMismatch || false,
      identityMismatchNote: cleanText(params.identityMismatchNote),
      attachmentUrls: params.attachmentUrls || [],
      capturedAfterCamp: params.capturedAfterCamp || false,
      extractedViaOcr: params.extractedViaOcr || false,
      enteredBy: user.name,
    });

    await db
      .update(stationChecklist)
      .set({
        status: "COMPLETED",
        arrivalStatus: "COMPLETED",
        isLocked: true,
        completedAt: new Date(),
        completedBy: user.name,
      })
      .where(
        and(
          eq(stationChecklist.employeeId, params.employeeId),
          eq(stationChecklist.campId, params.campId),
          eq(stationChecklist.station, station)
        )
      );

    await writeAudit(user, {
      action: "DIAGNOSTIC_RESULT_SAVED",
      entityType: "DIAGNOSTIC_RECORD",
      entityId: recordId,
      newState: {
        employeeId: params.employeeId,
        campId: params.campId,
        station,
        serviceCode: params.serviceCode,
        isAbnormal: params.isAbnormal || false,
        identityMismatch: params.identityMismatch || false,
        extractedViaOcr: params.extractedViaOcr || false,
        attachments: (params.attachmentUrls || []).length,
      },
    });

    revalidatePath("/diagnostics");
    revalidatePath("/lab");
    revalidatePath("/admin");
    return { success: true };
  } catch (error: unknown) {
    return { success: false, error: toActionError(error) };
  }
}

// Deduplicated Lab Queue with each employee's own saved lab values
export async function getLabQueue(campId: string) {
  try {
    await requireStationRead("PATHOLOGY_LAB", campId);
    const [rows, labRecords, campRows, allServices] = await Promise.all([
      db
        .select({
          employeeId: employees.id,
          uhid: employees.uhid,
          empCode: employees.empCode,
          fullName: employees.fullName,
          age: employees.age,
          gender: employees.gender,
          department: employees.department,
          bloodGroup: employees.bloodGroup,
          heightCm: employees.heightCm,
          weightKg: employees.weightKg,
          bmi: employees.bmi,
          assignedServiceIds: employees.assignedServiceIds,
          labKitBarcode: employees.labKitBarcode,
          bloodCollected: employees.bloodCollected,
          urineCollected: employees.urineCollected,
          agencyName: agencies.name,
          checklistStatus: stationChecklist.status,
          arrivalStatus: stationChecklist.arrivalStatus,
          isLocked: stationChecklist.isLocked,
        })
        .from(employees)
        .leftJoin(agencies, eq(employees.agencyId, agencies.id))
        .leftJoin(
          stationChecklist,
          and(
            eq(stationChecklist.employeeId, employees.id),
            eq(stationChecklist.campId, campId),
            eq(stationChecklist.station, "PATHOLOGY_LAB")
          )
        )
        .where(and(eq(employees.campId, campId), eq(employees.checkInStatus, "CHECKED_IN")))
        .orderBy(employees.uhid),
      db
        .select()
        .from(diagnosticRecords)
        .where(and(eq(diagnosticRecords.campId, campId), eq(diagnosticRecords.station, "PATHOLOGY_LAB")))
        .orderBy(desc(diagnosticRecords.createdAt)),
      db.select({ packageId: camps.packageId }).from(camps).where(eq(camps.id, campId)).limit(1),
      db.select().from(services).where(eq(services.isActive, true)),
    ]);

    let campServiceIds: string[] = [];
    if (campRows[0]?.packageId) {
      const pkg = await db
        .select({ activeServiceIds: clientPackages.activeServiceIds })
        .from(clientPackages)
        .where(eq(clientPackages.id, campRows[0].packageId))
        .limit(1);
      campServiceIds = pkg[0]?.activeServiceIds || [];
    }

    const serviceMap = new Map(allServices.map((s) => [s.id, s]));
    const recordMap = new Map<string, (typeof labRecords)[number]>();
    for (const rec of labRecords) {
      if (!recordMap.has(rec.employeeId)) recordMap.set(rec.employeeId, rec);
    }

    const seen = new Set<string>();
    const uniqueQueue = [];
    for (const r of rows) {
      if (!seen.has(r.employeeId)) {
        seen.add(r.employeeId);
        const savedRec = recordMap.get(r.employeeId);
        const empServiceIds =
          Array.isArray(r.assignedServiceIds) && r.assignedServiceIds.length > 0 ? r.assignedServiceIds : campServiceIds;

        const contractedLabServices = empServiceIds
          .map((id) => serviceMap.get(id))
          .filter((s): s is NonNullable<typeof s> => Boolean(s && s.station === "PATHOLOGY_LAB"));

        uniqueQueue.push({
          ...r,
          agencyName: r.agencyName || "Direct Payroll",
          checklistStatus: r.checklistStatus || "PENDING",
          arrivalStatus: r.arrivalStatus || "PENDING",
          isLocked: Boolean(r.isLocked),
          contractedLabServices,
          savedLabData: savedRec?.structuredData || null,
          savedFindings: savedRec?.findingsSummary || null,
          savedAbnormal: Boolean(savedRec?.isAbnormal),
          identityMismatch: Boolean(savedRec?.identityMismatch),
          identityMismatchNote: savedRec?.identityMismatchNote || null,
        });
      }
    }
    return uniqueQueue;
  } catch (err) {
    console.error("getLabQueue error:", err);
    return [];
  }
}

export async function saveLabPathologyResult(params: {
  employeeId: string;
  campId: string;
  bloodGroup?: string;
  labValues: Record<string, string>;
  findingsSummary: string;
  isAbnormal: boolean;
  identityMismatch?: boolean;
  identityMismatchNote?: string;
  extractedViaOcr: boolean;
  attachmentUrls?: string[];
}) {
  try {
    const { user } = await requireStationWrite("PATHOLOGY_LAB", params.campId);
    await assertEmployeeInCamp(user, params.employeeId, params.campId);

    const bloodGroup = cleanText(params.bloodGroup);
    if (bloodGroup) {
      const prev = (
        await db.select({ bloodGroup: employees.bloodGroup }).from(employees).where(eq(employees.id, params.employeeId)).limit(1)
      )[0];
      if (prev?.bloodGroup !== bloodGroup) {
        await db.update(employees).set({ bloodGroup }).where(eq(employees.id, params.employeeId));
        await writeAudit(user, {
          action: "BLOOD_GROUP_RECORDED",
          entityType: "EMPLOYEE",
          entityId: params.employeeId,
          previousState: { bloodGroup: prev?.bloodGroup ?? null },
          newState: { bloodGroup },
        });
      }
    }
  } catch (err: unknown) {
    return { success: false, error: toActionError(err) };
  }

  return await saveDiagnosticResult({
    employeeId: params.employeeId,
    campId: params.campId,
    station: "PATHOLOGY_LAB",
    serviceCode: "SRV_PATHOLOGY_LAB",
    structuredData: params.labValues,
    findingsSummary: params.findingsSummary,
    isAbnormal: params.isAbnormal,
    identityMismatch: params.identityMismatch,
    identityMismatchNote: params.identityMismatchNote,
    extractedViaOcr: params.extractedViaOcr,
    attachmentUrls: params.attachmentUrls || [],
  });
}

export async function getLabMismatchAlerts(campId?: string) {
  try {
    const user = await requireUser([...OVERSIGHT_READ_ROLES, "LAB_TECHNICIAN", ...SIGNING_DOCTOR_ROLES]);
    if (campId && campId !== "all") await assertCampAccess(user, campId);
    return await db
      .select({
        id: diagnosticRecords.id,
        employeeId: diagnosticRecords.employeeId,
        employeeName: employees.fullName,
        uhid: employees.uhid,
        campId: diagnosticRecords.campId,
        note: diagnosticRecords.identityMismatchNote,
        createdAt: diagnosticRecords.createdAt,
      })
      .from(diagnosticRecords)
      .innerJoin(employees, eq(diagnosticRecords.employeeId, employees.id))
      .where(
        campId && campId !== "all"
          ? and(eq(diagnosticRecords.identityMismatch, true), eq(diagnosticRecords.campId, campId))
          : eq(diagnosticRecords.identityMismatch, true)
      )
      .orderBy(desc(diagnosticRecords.createdAt))
      .limit(500);
  } catch {
    return [];
  }
}

export async function getEmployeeFullDossier(employeeId: string, campId: string) {
  try {
    const user = await requireUser([...MRD_READ_ROLES, "LAB_TECHNICIAN"]);
    await assertEmployeeInCamp(user, employeeId, campId);

    const [empRows, fieldExamRows, diagRows, reviewRows, campRows, allServices] = await Promise.all([
      db
        .select({ employee: employees, agencyName: agencies.name })
        .from(employees)
        .leftJoin(agencies, eq(employees.agencyId, agencies.id))
        .where(eq(employees.id, employeeId))
        .limit(1),
      db.select().from(fieldDoctorExams).where(eq(fieldDoctorExams.employeeId, employeeId)).limit(1),
      db
        .select()
        .from(diagnosticRecords)
        .where(and(eq(diagnosticRecords.employeeId, employeeId), eq(diagnosticRecords.campId, campId))),
      db.select().from(doctorReviews).where(eq(doctorReviews.employeeId, employeeId)).limit(1),
      db.select({ packageId: camps.packageId }).from(camps).where(eq(camps.id, campId)).limit(1),
      db.select().from(services).where(eq(services.isActive, true)),
    ]);

    let campServiceIds: string[] = [];
    if (campRows[0]?.packageId) {
      const pkg = await db
        .select({ activeServiceIds: clientPackages.activeServiceIds })
        .from(clientPackages)
        .where(eq(clientPackages.id, campRows[0].packageId))
        .limit(1);
      campServiceIds = pkg[0]?.activeServiceIds || [];
    }

    const emp = empRows[0]?.employee || null;
    const effectiveIds =
      emp?.assignedServiceIds && emp.assignedServiceIds.length > 0 ? emp.assignedServiceIds : campServiceIds;

    const contractedServices = allServices.filter((s) => effectiveIds.includes(s.id));

    return {
      employee: emp,
      agencyName: empRows[0]?.agencyName || "Direct Payroll",
      fieldExam: fieldExamRows[0] || null,
      diagnostics: diagRows,
      review: reviewRows[0] || null,
      contractedServices,
    };
  } catch (err: unknown) {
    console.error("getEmployeeFullDossier error:", err);
    return null;
  }
}

export async function officeDoctorUpdateEmployeeData(params: {
  employeeId: string;
  pastHistory?: string;
  coMorbidities?: string;
  bloodGroup?: string;
  bpSystolic?: string;
  bpDiastolic?: string;
  pulseBpm?: string;
  spo2?: string;
  reason?: string;
}) {
  try {
    const user = await requireUser(SIGNING_DOCTOR_ROLES);
    await assertEmployeeAccess(user, params.employeeId);

    const previous = (
      await db
        .select({
          pastHistory: employees.pastHistory,
          coMorbidities: employees.coMorbidities,
          bloodGroup: employees.bloodGroup,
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

    const vitals = {
      doctorBpSystolic: optionalNumber(params.bpSystolic, "BP systolic", CLINICAL_RANGES.bpSystolic),
      doctorBpDiastolic: optionalNumber(params.bpDiastolic, "BP diastolic", CLINICAL_RANGES.bpDiastolic),
      doctorPulseBpm: optionalNumber(params.pulseBpm, "Pulse", CLINICAL_RANGES.pulseBpm),
      doctorSpo2: optionalNumber(params.spo2, "SpO2", CLINICAL_RANGES.spo2),
    };
    // Only record a doctor override when the values differ from what is currently effective;
    // nurse originals stay untouched in their own columns.
    const effective = {
      doctorBpSystolic: previous?.doctorBpSystolic ?? previous?.nurseBpSystolic ?? null,
      doctorBpDiastolic: previous?.doctorBpDiastolic ?? previous?.nurseBpDiastolic ?? null,
      doctorPulseBpm: previous?.doctorPulseBpm ?? previous?.nursePulseBpm ?? null,
      doctorSpo2: previous?.doctorSpo2 ?? previous?.nurseSpo2 ?? null,
    };
    const vitalsChanged = (Object.keys(vitals) as (keyof typeof vitals)[]).some(
      (k) => (vitals[k] ?? null) !== (effective[k] ?? null)
    );

    const update = {
      ...(params.pastHistory !== undefined ? { pastHistory: cleanText(params.pastHistory) } : {}),
      ...(params.coMorbidities !== undefined ? { coMorbidities: cleanText(params.coMorbidities) } : {}),
      ...(params.bloodGroup !== undefined ? { bloodGroup: cleanText(params.bloodGroup) } : {}),
      ...(vitalsChanged ? { ...vitals, doctorVitalsRewritten: true } : {}),
    };

    if (Object.keys(update).length > 0) {
      await db.update(employees).set(update).where(eq(employees.id, params.employeeId));
    }

    await writeAudit(user, {
      action: "OFFICE_DOCTOR_CLINICAL_EDIT",
      entityType: "EMPLOYEE",
      entityId: params.employeeId,
      previousState: previous || null,
      newState: { ...update, vitalsChanged, reason: cleanText(params.reason) },
    });

    revalidatePath("/doctor/office");
    return { success: true };
  } catch (err: unknown) {
    return { success: false, error: toActionError(err) };
  }
}
