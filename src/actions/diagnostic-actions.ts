// src/actions/diagnostic-actions.ts
"use server";

import { markOnlineEdits } from "@/lib/online-edits";
import { looksAbnormal, reportFollowsStations } from "@/lib/report-follows";
import { assertKnownStation, loadDesk } from "@/lib/desk-store";
import { evaluateDeskValues } from "@/lib/desks";
import { db, withTransaction } from "@/db";
import {
  employees,
  agencies,
  stationChecklist,
  diagnosticRecords,
  fieldDoctorExams,
  doctorReviews,
  services,
  labParameterAliases,
  files,
  stationTypeEnum,
  visitTestChanges,
  reportPrints,
  reportPrintAttempts,
} from "@/db/schema";
import { eq, and, desc, inArray, sql, or, ilike } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { nanoid } from "nanoid";
import {
  assertCampAccess,
  assertEmployeeAccess,
  assertEmployeeInCamp,
  getCurrentUser,
  requireStationArrival,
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
  stationReadRoles, technicianDesks } from "@/lib/policy";
import { CLINICAL_RANGES, ValidationError, cleanText, optionalNumber, toActionError } from "@/lib/action-errors";
import { getCampServiceConfig, type SnapshotService } from "@/lib/camp-config";
import { diagnosticListColumns, filesForRecords, isFinalReviewLocked, linkFilesToRecord, pendingReportStations } from "@/lib/diagnostic-files";
import { contractedLabTests, isBloodGroupTest, labTestCatalogue, loadLabLibrary, toLabTest, type LabTest } from "@/lib/lab-library";
import { abnormalKeysOf, type LabParameter } from "@/lib/lab-params";
import { cleanTemplateFields, type TemplateDesk } from "@/lib/templates";
import { redactJudgement } from "@/lib/judgement";
import { requiredSignoffs } from "@/lib/specialist-signoff";
import { certificateDates, clientReportOptions } from "@/lib/report-options";

import { normalizeBloodGroup } from "@/lib/import-values";
import { visitTests } from "@/lib/visit-tests";
const PFR_CODE = "SRV_PFR";

// Diagnostic desks whose findings box has a normal template (Phase 3C).
const TEMPLATE_STATIONS = new Set<string>(["CHEST_XRAY", "ECG", "SPIROMETRY_PFT", "AUDIOMETRY"]);

async function assertStation(station: string, opts: { allowInactive?: boolean } = {}): Promise<Station> {
  return assertKnownStation(String(station ?? ""), opts);
}

/** Lab parameter library: database edits over the standard defaults (names, units, ranges). */
export async function getLabParameterAliases(): Promise<LabParameter[]> {
  try {
    await requireUser();
    return await loadLabLibrary();
  } catch {
    return [];
  }
}

/** Active lab tests that can be added at the lab desk as "Extra (not in package)". */
export async function getLabTestCatalogue(): Promise<LabTest[]> {
  try {
    await requireUser(stationReadRoles("PATHOLOGY_LAB"));
    const lib = await loadLabLibrary();
    return await labTestCatalogue(new Set(lib.map((p) => p.canonicalKey)));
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
  normalMinFemale?: string;
  normalMaxFemale?: string;
  paramGroup?: string;
  /** Name of the doctor who checked this range now (records the check with today's date). */
  checkedByDoctor?: string;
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

    const range = {
      normalMin: cleanText(params.normalMin),
      normalMax: cleanText(params.normalMax),
      normalMinFemale: cleanText(params.normalMinFemale),
      normalMaxFemale: cleanText(params.normalMaxFemale),
      normalText: cleanText(params.normalText),
    };
    const rangeChanged =
      !previous ||
      (Object.keys(range) as (keyof typeof range)[]).some((k) => (previous[k] ?? null) !== range[k]);
    const doctor = cleanText(params.checkedByDoctor);
    const values = {
      displayLabel,
      unit: cleanText(params.unit),
      ...range,
      paramGroup: cleanText(params.paramGroup) ?? previous?.paramGroup ?? null,
      aliases: cleanAliases,
      // A doctor's check stays only while the range is unchanged; a changed range needs a new check.
      reviewedByName: doctor ?? (rangeChanged ? null : previous?.reviewedByName ?? null),
      reviewedAt: doctor ? new Date() : rangeChanged ? null : previous?.reviewedAt ?? null,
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
    if (!user) return { role: "GUEST", assignedStation: null, desks: [] as string[] };
    // desks = main desk + extra desks; a technician sees only these (also enforced on the server).
    return { role: user.role, assignedStation: user.assignedStation, desks: technicianDesks(user) };
  } catch {
    return { role: "GUEST", assignedStation: null, desks: [] as string[] };
  }
}

export async function getStationQueue(campId: string, station: Station) {
  try {
    await requireStationRead(await assertStation(station), campId);
    const rows = await db
      .select({
        employeeId: employees.id,
        assignedServiceIds: employees.assignedServiceIds,
        uhid: employees.uhid,
        empCode: employees.empCode,
        fullName: employees.fullName,
        age: employees.age,
        gender: employees.gender,
        department: employees.department,
        heightCm: employees.heightCm,
        weightKg: employees.weightKg,
        bmi: employees.bmi,
        dutyShift: employees.dutyShift,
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
    // The desk that does Peak Flow (PFR) – the PFT desk by default; the Super Admin may move PFR to another desk
    // (0027) – shows a PFR box for people whose tests include it.
    const pfr = await pfrSetup(campId);
    if (station === pfr.station && !station.startsWith("DESK_")) {
      // 0026: per person – PEFR (often for everyone) and the desk's other tests (often selected people) are separate.
      const otherIds = await otherTestIdsAt(station, pfr.config.services);
      return rows.map(({ assignedServiceIds, ...r }) => {
        const mine = visitTests(assignedServiceIds, pfr.config.serviceIds, pfr.config.optionalServiceIds);
        return { ...r, needsPfr: mine.some((id) => pfr.ids.has(id)), needsSpirometry: mine.some((id) => otherIds.has(id)) };
      });
    }
    return rows.map(({ assignedServiceIds: _a, ...r }) => {
      void _a;
      return { ...r, needsPfr: false };
    });
  } catch (err: unknown) {
    console.error("Error fetching station queue:", err);
    return [];
  }
}

export async function markDiagnosticArrived(
  employeeId: string,
  campId: string,
  station: Station,
  /** "Keep and retry": the wanted state, so a replayed press never flips it back. */
  want?: "ARRIVED" | "PENDING"
) {
  try {
    const stn = await assertStation(station);
    const { user } = await requireStationArrival(stn, campId);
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
    if (want && want === current) return { success: true, arrivalStatus: current };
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

type DiagnosticSaveParams = {
  employeeId: string;
  campId: string;
  station: Station;
  serviceCode: string;
  structuredData?: Record<string, unknown>;
  findingsSummary: string;
  isAbnormal?: boolean;
  identityMismatch?: boolean;
  identityMismatchNote?: string;
  /** Ticked "I checked, it's correct" for a report whose name did not match. */
  identityConfirmed?: boolean;
  attachmentUrls?: string[];
  capturedAfterCamp?: boolean;
  extractedViaOcr?: boolean;
  /** Uploaded file ids (via /api/files) to attach to this result. */
  fileIds?: string[];
  /** Phase 3A: test done at the desk now; the report file (and findings) are attached later. */
  attachLater?: boolean;
  /** Phase 3C: ["findingsSummary"] when the findings were saved still as the pre-filled template. */
  templateFields?: string[];
  /** Ignored: the author is always the signed-in user. */
  enteredBy?: string;
};

/** Lab only (owner 26-12-2026): interim report, and "replace the saved lab result with the final report". */
type LabReplaceParams = {
  /** The report is an interim report (some results still pending) – the final report follows. */
  interim?: boolean;
  /** Replace the person's saved lab result with this (final) report – Super Admin / Admin, also after sign-off. */
  replaceFinal?: boolean;
  replaceReason?: string;
};

export async function saveDiagnosticResult(params: DiagnosticSaveParams) {
  // Lab values must go through saveLabPathologyResult (package-only parameters, abnormal flags).
  if (params.station === "PATHOLOGY_LAB") {
    return { success: false, error: "Lab results are saved from the Laboratory desk." };
  }
  return storeDiagnosticResult(params);
}

/**
 * Wrong-person report (owner 30-11-2026): when the report's name does not match the patient, it can be
 * saved only after the technician ticks "I checked, it's correct". The note keeps who checked and when.
 */
function identityNoteAfterCheck(
  user: { name: string },
  mismatch: boolean | undefined,
  note: string | undefined,
  confirmed: boolean | undefined
): string | null {
  const clean = cleanText(note);
  if (!mismatch) return clean;
  if (!confirmed) {
    throw new ValidationError(`MISMATCH: the report does not match this patient. Check it, then tick "I checked, it's correct" to save.`);
  }
  const at = new Date().toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
  return `${clean || "Report name did not match the patient."} · Checked by ${user.name} (${at}): confirmed correct.`.slice(0, 1000);
}

async function storeDiagnosticResult(
  params: DiagnosticSaveParams & LabReplaceParams & { extraServiceIds?: string[]; abnormalKeys?: string[] }
) {
  try {
    const station = await assertStation(params.station);
    const { user } = await requireStationWrite(station, params.campId);
    await assertEmployeeInCamp(user, params.employeeId, params.campId);
    // Owner 26-12-2026: lab reports after the doctor's sign-off (first report, or the final replacing the interim)
    // only by Super Admin / Admin; the sign-off stays and the doctor confirms the new result (final-lab.ts).
    const isLab = station === "PATHOLOGY_LAB";
    const isAdmin = (ADMIN_ROLES as readonly string[]).includes(user.role);
    const afterSignoff = isLab ? await isFinalReviewLocked(params.employeeId) : false;
    const replaceFinal = isLab && Boolean(params.replaceFinal);
    if ((afterSignoff || replaceFinal) && !isAdmin) {
      throw new ValidationError(
        afterSignoff
          ? "This person's report is already signed. Only Super Admin / Admin can add or replace a lab report after sign-off."
          : "Only Super Admin / Admin can replace a saved lab result with the final report."
      );
    }
    if (params.replaceFinal && !isLab) throw new ValidationError("Replacing with the final report is for lab results only.");
    if (replaceFinal && !(params.fileIds ?? []).length) throw new ValidationError("Attach the final lab report file.");
    const replaceReason = replaceFinal ? cleanText(params.replaceReason) || "Final lab report replaces the interim report" : null;
    const identityNote = identityNoteAfterCheck(user, params.identityMismatch, params.identityMismatchNote, params.identityConfirmed);
    let fileIds = params.fileIds ?? [];
    if (params.attachLater && fileIds.length) {
      throw new ValidationError("Choose either 'attach report later' or attach the file now, not both.");
    }
    // Desks added in settings: only their own fields are kept; ranges / abnormal answers flag the result.
    const desk = await loadDesk(station);
    if (desk) {
      if (!desk.allowReport && (fileIds.length || params.attachLater)) {
        throw new ValidationError("This desk does not take report uploads.");
      }
      const checked = evaluateDeskValues(desk, params.structuredData);
      if (checked.problems.length) throw new ValidationError(checked.problems.join(" "));
      // 04-12-2026: a required report must be attached now or marked "attach later"
      if (desk.reportRequired && !fileIds.length && !params.attachLater) {
        throw new ValidationError("This desk needs its report – attach the file / photo, or choose 'Done – attach report later'.");
      }
      // files of the named upload fields are linked to this result too (checked like any report file)
      const fieldFiles = desk.fields.filter((f) => f.type === "upload").flatMap((f) => String(checked.values[f.key] ?? "").split(",").filter(Boolean));
      if (fieldFiles.length) fileIds = Array.from(new Set([...fileIds, ...fieldFiles]));
      const hasFindings = Boolean(String(params.findingsSummary || "").trim());
      if (!params.attachLater && !hasFindings && Object.keys(checked.values).length === 0 && !fileIds.length) {
        throw new ValidationError("Fill in the desk's fields or the findings (or attach the report).");
      }
      params = {
        ...params,
        structuredData: checked.values,
        isAbnormal: Boolean(params.isAbnormal) || checked.abnormalKeys.length > 0,
        abnormalKeys: checked.abnormalKeys,
      };
    } else if (station !== "PATHOLOGY_LAB" && !params.attachLater && !String(params.findingsSummary || "").trim()) {
      // Lab results are the parameter values themselves; a written summary is optional there.
      // 0026: a person with PEFR only (no spirometry) is done with the PEFR value alone.
      const pefrOnly =
        station === (await pfrSetup(params.campId)).station &&
        String((params.structuredData as Record<string, unknown> | undefined)?.pfr ?? "").trim() !== "" &&
        !(await hasOtherTestAt(params.employeeId, params.campId, station));
      if (!pefrOnly) throw new ValidationError("Enter the findings, or choose 'Done – attach report later'.");
    }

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

    // previous lab result (the interim) – its active report files are marked REPLACED by the final report
    const previousLab = replaceFinal
      ? (await db.select({ id: diagnosticRecords.id }).from(diagnosticRecords)
          .where(and(eq(diagnosticRecords.employeeId, params.employeeId), eq(diagnosticRecords.campId, params.campId), eq(diagnosticRecords.station, station)))
          .orderBy(desc(diagnosticRecords.createdAt)).limit(1))[0] ?? null
      : null;
    if (replaceFinal && !previousLab) throw new ValidationError("No saved lab result to replace – save it as a normal lab result.");
    if (!replaceFinal) {
      if (lockCheck[0]?.isLocked) {
        return {
          success: false,
          error: isLab && isAdmin
            ? "A lab result is already saved for this person. To put the final report in its place, choose 'Replace with final report'."
            : "Entry is LOCKED. Request Camp Coordinator approval to rewrite.",
        };
      }
      // after the sign-off the person is not at the lab desk any more – the report is simply added (Admin)
      if (!(isLab && afterSignoff) && (lockCheck.length === 0 || lockCheck[0].arrivalStatus !== "ARRIVED")) {
        return { success: false, error: "Mandatory: Click 'Mark As Arrived' first before saving." };
      }
    }

    const serviceRecord = await db
      .select({ id: services.id })
      .from(services)
      .where(eq(services.code, params.serviceCode))
      .limit(1);

    // Phase 1: never invent a dangling service id; store NULL when the code is not catalogued.
    const serviceId = serviceRecord[0]?.id || null;
    const recordId = `diag_${nanoid(10)}`;
    // The PFR desk (PFT by default): the only structured value is Peak Flow (PFR, L/min); anything else is dropped.
    if (station === "SPIROMETRY_PFT" || (!station.startsWith("DESK_") && station === (await pfrSetup(params.campId)).station)) {
      const raw = String((params.structuredData as Record<string, unknown> | undefined)?.pfr ?? "").trim();
      if (raw) {
        const n = Number(raw);
        if (!Number.isFinite(n) || n < 50 || n > 1000) throw new ValidationError("PFR must be between 50 and 1000 L/min.");
        params = { ...params, structuredData: { pfr: String(Math.round(n)) } };
      } else params = { ...params, structuredData: {} };
    }

    // New results are appended (a correction after unlock adds a new row; earlier rows are kept).
    // Result, file links and station status commit together.
    await withTransaction(async (tx) => {
      await tx.insert(diagnosticRecords).values({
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
        identityMismatchNote: identityNote,
        attachmentUrls: params.attachmentUrls || [],
        capturedAfterCamp: params.capturedAfterCamp || false,
        extractedViaOcr: params.extractedViaOcr || false,
        reportStatus: params.attachLater ? "REPORT_PENDING" : "COMPLETE",
        extraServiceIds: params.extraServiceIds ?? [],
        abnormalKeys: params.abnormalKeys ?? [],
        templateFields: TEMPLATE_STATIONS.has(station) ? cleanTemplateFields(station as TemplateDesk, params.templateFields) : [],
        isInterim: isLab && Boolean(params.interim),
        enteredBy: user.name,
      });
      await linkFilesToRecord(tx, fileIds, { recordId, employeeId: params.employeeId, campId: params.campId, station });
      if (previousLab && fileIds.length) {
        await tx
          .update(files)
          .set({ status: "REPLACED", replacedByFileId: fileIds[0], replaceReason, replacedAt: new Date(), replacedBy: user.name })
          .where(and(eq(files.entityType, "DIAGNOSTIC_RECORD"), eq(files.entityId, previousLab.id), eq(files.status, "ACTIVE")));
      }
      if (isLab && afterSignoff) {
        // printed / downloaded copies carry the old lab result → back to "Print pending" (history in the audit log)
        await tx.delete(reportPrints).where(and(eq(reportPrints.employeeId, params.employeeId), eq(reportPrints.campId, params.campId)));
        await tx.delete(reportPrintAttempts).where(and(eq(reportPrintAttempts.employeeId, params.employeeId), eq(reportPrintAttempts.campId, params.campId)));
      }
      if (lockCheck.length === 0 && isLab && (afterSignoff || replaceFinal)) {
        await tx.insert(stationChecklist).values({ id: `chk_${nanoid(10)}`, employeeId: params.employeeId, campId: params.campId, station, status: "COMPLETED", arrivalStatus: "COMPLETED", arrivedAt: new Date(), completedAt: new Date(), completedBy: user.name, isLocked: true });
      }
      // The test itself is done (the person did the test) — only the report may follow later.
      await tx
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
    });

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
        files: fileIds,
        reportStatus: params.attachLater ? "REPORT_PENDING" : "COMPLETE",
        templateFields: TEMPLATE_STATIONS.has(station) ? cleanTemplateFields(station as TemplateDesk, params.templateFields) : [],
        ...(station === "PATHOLOGY_LAB"
          ? { extraServiceIds: params.extraServiceIds ?? [], abnormalKeys: params.abnormalKeys ?? [] }
          : {}),
        ...(desk ? { values: params.structuredData, abnormalKeys: params.abnormalKeys ?? [] } : {}),
        ...(isLab ? { interim: Boolean(params.interim), afterSignoff, replaceFinal, ...(previousLab ? { replacedRecordId: previousLab.id, reason: replaceReason } : {}) } : {}),
      },
    });
    if (isLab && (afterSignoff || replaceFinal)) {
      await writeAudit(user, {
        action: afterSignoff ? "LAB_REPORT_AFTER_SIGNOFF" : "LAB_REPORT_REPLACED_FINAL",
        entityType: "EMPLOYEE",
        entityId: params.employeeId,
        newState: { campId: params.campId, recordId, replacedRecordId: previousLab?.id ?? null, interim: Boolean(params.interim), reason: replaceReason, printStatusReset: afterSignoff, files: fileIds },
      });
      revalidatePath("/doctor/office");
      revalidatePath("/print-centre");
    }

    revalidatePath("/diagnostics");
    revalidatePath("/lab");
    revalidatePath("/desk");
    revalidatePath("/admin");
    return { success: true };
  } catch (error: unknown) {
    return { success: false, error: toActionError(error) };
  }
}

// Deduplicated Lab Queue with each employee's own saved lab values
/**
 * Lab queue. Without `opts`: everyone (used by lab-report reading to find the patient). With `opts` (the Lab
 * screen, 04-12-2026): search and a page of people done by the database, and only their lab results – fast on
 * big camps and on phones, every 8 s.
 */
export async function getLabQueue(campId: string, opts?: { search?: string; limit?: number; offset?: number }) {
  try {
    await requireStationRead("PATHOLOGY_LAB", campId);
    const term = String(opts?.search ?? "").trim();
    const like = term ? `%${term.replace(/[%_\\]/g, (m) => "\\" + m)}%` : "";
    const listWhere = and(
      eq(employees.campId, campId),
      eq(employees.checkInStatus, "CHECKED_IN"),
      ...(like ? [or(ilike(employees.fullName, like), ilike(employees.uhid, like), ilike(employees.empCode, like), ilike(employees.labKitBarcode, like))!] : [])
    );
    const limit = opts ? Math.min(Math.max(Number(opts.limit) || 100, 1), 500) : null;
    const offset = opts ? Math.max(Number(opts.offset) || 0, 0) : 0;
    const [rows, campConfig, allServices, library] = await Promise.all([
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
          dutyShift: employees.dutyShift,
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
        .where(listWhere)
        .orderBy(employees.uhid)
        .limit(limit ?? 100000)
        .offset(offset),
      getCampServiceConfig(campId),
      db.select().from(services).where(eq(services.isActive, true)),
      loadLabLibrary(),
    ]);
    const knownKeys = new Set(library.map((p) => p.canonicalKey));
    // only the lab results of the people on this page
    const pageIds = Array.from(new Set(rows.map((r) => r.employeeId)));
    const labRecords = pageIds.length
      ? await db
          .select(diagnosticListColumns)
          .from(diagnosticRecords)
          .where(and(eq(diagnosticRecords.campId, campId), eq(diagnosticRecords.station, "PATHOLOGY_LAB"), inArray(diagnosticRecords.employeeId, pageIds)))
          .orderBy(desc(diagnosticRecords.createdAt))
      : [];

    // This camp's frozen package (Phase 2); snapshot definitions take precedence over the
    // live catalogue, which only supplies person-specific extras.
    const campServiceIds = campConfig.serviceIds;
    const serviceMap = new Map<string, SnapshotService>(
      allServices.map((s) => [s.id, { ...s, station: s.station as string }])
    );
    for (const s of campConfig.services) serviceMap.set(s.id, s);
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
        // 0026 (fixed 04-12-2026): the person's tests, else the package's tests FOR EVERYONE – never the
        // "selected employees only" tests for people who were not selected.
        const empServiceIds = visitTests(r.assignedServiceIds, campServiceIds, campConfig.optionalServiceIds);

        const contractedLabServices = empServiceIds
          .map((id) => serviceMap.get(id))
          .filter((s): s is NonNullable<typeof s> => Boolean(s && s.station === "PATHOLOGY_LAB"));

        uniqueQueue.push({
          ...r,
          agencyName: r.agencyName || "Direct Payroll",
          checklistStatus: r.checklistStatus || "PENDING",
          arrivalStatus: r.arrivalStatus || "PENDING",
          isLocked: Boolean(r.isLocked),
          labTests: contractedLabServices.map((s) => toLabTest(s, knownKeys)),
          savedExtraServiceIds: savedRec?.extraServiceIds ?? [],
          savedLabData: (savedRec?.structuredData as Record<string, string> | null) || null,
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
  identityConfirmed?: boolean;
  extractedViaOcr: boolean;
  attachmentUrls?: string[];
  /** Lab report PDFs uploaded for this patient (kept as the patient's lab report files). */
  fileIds?: string[];
  /** Lab tests added at the desk that are not in the patient's package ("Extra"). */
  extraServiceIds?: string[];
} & LabReplaceParams) {
  let values: Record<string, string> = {};
  let extraIds: string[] = [];
  let abnormal: string[] = [];
  let labUser: Awaited<ReturnType<typeof requireStationWrite>>["user"] | null = null;
  try {
    const { user } = await requireStationWrite("PATHOLOGY_LAB", params.campId);
    await assertEmployeeInCamp(user, params.employeeId, params.campId);
    const gender = (
      await db.select({ gender: employees.gender }).from(employees).where(eq(employees.id, params.employeeId)).limit(1)
    )[0]?.gender;

    // Only parameters of tests in this patient's package, or of tests added as "Extra".
    const library = await loadLabLibrary();
    const knownKeys = new Set(library.map((p) => p.canonicalKey));
    const [contracted, catalogue] = await Promise.all([
      contractedLabTests(params.employeeId, params.campId, knownKeys),
      labTestCatalogue(knownKeys),
    ]);
    const contractedIds = new Set(contracted.map((t) => t.id));
    extraIds = Array.from(new Set(params.extraServiceIds ?? [])).filter((id) => !contractedIds.has(id));
    const extras = extraIds.map((id) => catalogue.find((t) => t.id === id));
    if (extras.some((t) => !t)) throw new ValidationError("An added test is not an active lab test.");
    const allowed = new Set([...contracted, ...(extras as LabTest[])].flatMap((t) => t.keys));

    for (const [k, v] of Object.entries(params.labValues || {})) {
      const val = String(v ?? "").trim();
      if (!val) continue;
      if (!allowed.has(k)) {
        const label = library.find((p) => p.canonicalKey === k)?.displayLabel || k;
        throw new ValidationError(`${label} is not in this patient's package. Add the test as "Extra" first.`);
      }
      if (val.length > 60) throw new ValidationError(`Value for ${k} is too long.`);
      values[k] = val;
    }
    // 0030: the Blood Group test has no value boxes – the lab's Blood Group box (group + Rh) is its result.
    const hasBloodGroupTest = [...contracted, ...(extras as LabTest[])].some((t) => isBloodGroupTest(t.code));
    if (allowed.size === 0 && !hasBloodGroupTest) {
      throw new ValidationError("No lab tests in this patient's package. Add a test as \"Extra\" to enter values.");
    }
    const bgIn = cleanText(params.bloodGroup);
    if (bgIn && !normalizeBloodGroup(bgIn)) throw new ValidationError("Blood group must be A, B, AB or O with Rh +ve / -ve (e.g. B +ve).");
    if (hasBloodGroupTest && !bgIn) {
      const had = (await db.select({ bg: employees.bloodGroup }).from(employees).where(eq(employees.id, params.employeeId)).limit(1))[0]?.bg;
      if (!normalizeBloodGroup(had)) throw new ValidationError("Choose the blood group (group and Rh) – Blood Group is in this patient's package.");
    }
    abnormal = abnormalKeysOf(values, library, gender);

    labUser = user;
  } catch (err: unknown) {
    return { success: false, error: toActionError(err) };
  }

  const stored = await storeDiagnosticResult({
    employeeId: params.employeeId,
    campId: params.campId,
    station: "PATHOLOGY_LAB",
    serviceCode: "SRV_PATHOLOGY_LAB",
    structuredData: values,
    findingsSummary: params.findingsSummary,
    // Abnormal when the technician says so OR any value is outside its range.
    isAbnormal: Boolean(params.isAbnormal) || abnormal.length > 0,
    identityMismatch: params.identityMismatch,
    identityMismatchNote: params.identityMismatchNote,
    identityConfirmed: params.identityConfirmed,
    extractedViaOcr: params.extractedViaOcr,
    attachmentUrls: params.attachmentUrls || [],
    fileIds: params.fileIds ?? [],
    extraServiceIds: extraIds,
    abnormalKeys: abnormal,
    interim: params.interim,
    replaceFinal: params.replaceFinal,
    replaceReason: params.replaceReason,
  });
  // Blood group only once the lab result itself was accepted (04-12-2026: a refused save – not arrived, locked,
  // wrong patient – must not change the blood group).
  // saved in one format, e.g. "B +ve" (the summary, card and Excel print it as it is)
  const bgNorm = normalizeBloodGroup(cleanText(params.bloodGroup));
  const bloodGroup = bgNorm ? `${bgNorm.slice(0, -1)} ${bgNorm.endsWith("+") ? "+ve" : "-ve"}` : "";
  if (stored.success && bloodGroup && labUser) {
    try {
      const user = labUser;
      const prev = (
        await db.select({ bloodGroup: employees.bloodGroup, declared: employees.declaredBloodGroup }).from(employees).where(eq(employees.id, params.employeeId)).limit(1)
      )[0];
      // 0026: lab result wins; a difference from the client's declared blood group is flagged for Vyora to check.
      const declared = normalizeBloodGroup(prev?.declared);
      const tested = normalizeBloodGroup(bloodGroup);
      const mismatch = Boolean(declared && tested && declared !== tested);
      if (prev?.bloodGroup !== bloodGroup || mismatch) {
        await db.update(employees).set({ bloodGroup, bloodGroupMismatch: mismatch }).where(eq(employees.id, params.employeeId));
        await markOnlineEdits(params.employeeId, ["bloodGroup", "bloodGroupMismatch"]);
        if (mismatch)
          await writeAudit(user, { action: "BLOOD_GROUP_MISMATCH", entityType: "EMPLOYEE", entityId: params.employeeId, newState: { declared, tested } });
        await writeAudit(user, {
          action: "BLOOD_GROUP_RECORDED",
          entityType: "EMPLOYEE",
          entityId: params.employeeId,
          previousState: { bloodGroup: prev?.bloodGroup ?? null },
          newState: { bloodGroup },
        });
      }
    } catch (err: unknown) {
      return { success: false, error: toActionError(err) };
    }
  }
  return stored;
}

/** Lab screen header: people checked in, and how many have a lab report with a name mismatch. */
export async function getLabQueueSummary(campId: string) {
  try {
    await requireStationRead("PATHOLOGY_LAB", campId);
    const [t, m] = await Promise.all([
      db.select({ n: sql<number>`count(*)::int` }).from(employees).where(and(eq(employees.campId, campId), eq(employees.checkInStatus, "CHECKED_IN"))),
      db
        .select({ n: sql<number>`count(distinct ${diagnosticRecords.employeeId})::int` })
        .from(diagnosticRecords)
        .where(and(eq(diagnosticRecords.campId, campId), eq(diagnosticRecords.station, "PATHOLOGY_LAB"), eq(diagnosticRecords.identityMismatch, true))),
    ]);
    return { total: t[0]?.n ?? 0, mismatch: m[0]?.n ?? 0 };
  } catch {
    return { total: 0, mismatch: 0 };
  }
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

/** 0026: people whose lab blood group differs from the blood group the client declared (malpractice check). */
export async function getBloodGroupMismatchAlerts(campId?: string) {
  try {
    const user = await requireUser([...OVERSIGHT_READ_ROLES, ...SIGNING_DOCTOR_ROLES]);
    if (campId && campId !== "all") await assertCampAccess(user, campId);
    return await db
      .select({ employeeId: employees.id, employeeName: employees.fullName, uhid: employees.uhid, empCode: employees.empCode, campId: employees.campId, declared: employees.declaredBloodGroup, tested: employees.bloodGroup })
      .from(employees)
      .where(campId && campId !== "all" ? and(eq(employees.bloodGroupMismatch, true), eq(employees.campId, campId)) : eq(employees.bloodGroupMismatch, true))
      .limit(500);
  } catch {
    return [];
  }
}

export async function getEmployeeFullDossier(employeeId: string, campId: string) {
  try {
    const user = await requireUser([...MRD_READ_ROLES, "LAB_TECHNICIAN"]);
    await assertEmployeeInCamp(user, employeeId, campId);

    const [empRows, fieldExamRows, diagRows, reviewRows, campConfig, allServices] = await Promise.all([
      db
        .select({ employee: employees, agencyName: agencies.name })
        .from(employees)
        .leftJoin(agencies, eq(employees.agencyId, agencies.id))
        .where(eq(employees.id, employeeId))
        .limit(1),
      db.select().from(fieldDoctorExams).where(eq(fieldDoctorExams.employeeId, employeeId)).limit(1),
      db
        .select(diagnosticListColumns)
        .from(diagnosticRecords)
        .where(and(eq(diagnosticRecords.employeeId, employeeId), eq(diagnosticRecords.campId, campId))),
      db.select().from(doctorReviews).where(eq(doctorReviews.employeeId, employeeId)).limit(1),
      getCampServiceConfig(campId),
      db.select().from(services).where(eq(services.isActive, true)),
    ]);

    const emp = empRows[0]?.employee || null;
    // 0026: the person's own tests (default = the package's "for everyone" tests)
    const effectiveIds = visitTests(emp?.assignedServiceIds, campConfig.serviceIds, campConfig.optionalServiceIds);

    // Snapshot definitions first, live catalogue only for person-specific extras.
    const defs = new Map<string, SnapshotService>(allServices.map((s) => [s.id, { ...s, station: s.station as string }]));
    for (const s of campConfig.services) defs.set(s.id, s);
    const contractedServices = effectiveIds.map((id) => defs.get(id)).filter((s): s is SnapshotService => Boolean(s));

    // File metadata only (opened on demand via /api/files/:id — never re-sent as content).
    const fileRows = await filesForRecords(diagRows.map((d) => d.id));
    // Lab tests added at the desk that are not in the package (latest lab result).
    const latestLab = diagRows
      .filter((d) => d.station === "PATHOLOGY_LAB")
      .sort((a, b) => +new Date(b.createdAt) - +new Date(a.createdAt))[0];
    const extraIds = latestLab?.extraServiceIds ?? [];
    const options = await clientReportOptions(campId);
    const hideJudgement = Boolean(options?.hideJudgement);
    const certificate = await certificateDates(employeeId, reviewRows[0] ?? null, options?.defaultValidityMonths ?? 12);
    const labExtraTests = extraIds.length
      ? (await db.select({ name: services.name }).from(services).where(inArray(services.id, extraIds))).map((r) => r.name)
      : [];
    return {
      labExtraTests,
      employee: emp,
      agencyName: empRows[0]?.agencyName || "Direct Payroll",
      fieldExam: fieldExamRows[0] || null,
      diagnostics: diagRows.map((d) => ({ ...d, files: fileRows.filter((f) => f.entityId === d.id && f.status === "ACTIVE") })),
      pendingReports: await pendingReportStations(employeeId, campId),
      /** Specialist sign-offs this visit needs (signed copy of the report when done). */
      specialistSignoffs: await requiredSignoffs(employeeId, campId),
      review: redactJudgement(reviewRows[0] || null, user.role, hideJudgement),
      /** Client setting: judgement + remarks are left off the client's reports. */
      hideJudgementOnReports: hideJudgement,
      /** Client settings for the summary / health card (names hidden or shown). */
      reportOptions: { hideClientName: Boolean(options?.hideClientName), hideAgencyName: Boolean(options?.hideAgencyName), clientName: options?.clientName ?? "" },
      /** Examination date + valid till (fixed once signed). */
      certificate,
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
      await markOnlineEdits(params.employeeId, Object.keys(update));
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

// =========================================================================
// Phase 3A — "attach report later", pending reports, file replacement
// =========================================================================

const DIAGNOSTIC_DESKS = ["CHEST_XRAY", "ECG", "SPIROMETRY_PFT", "AUDIOMETRY"] as const;

async function assertDiagnosticDesk(station: string): Promise<Station> {
  if ((DIAGNOSTIC_DESKS as readonly string[]).includes(station)) return station as Station;
  // Desks added in settings that take reports (switched-off desks keep their old records).
  const desk = await loadDesk(station);
  if (desk?.allowReport) return station as Station;
  throw new ValidationError("Invalid diagnostic desk.");
}

/** Employees at this desk whose test is done but whose report file is still pending. */
export async function getPendingReports(campId: string, station: Station) {
  try {
    const stn = await assertDiagnosticDesk(station);
    await requireStationRead(stn, campId);
    const rows = await db
      .select({
        recordId: diagnosticRecords.id,
        employeeId: diagnosticRecords.employeeId,
        createdAt: diagnosticRecords.createdAt,
        enteredBy: diagnosticRecords.enteredBy,
        reportStatus: diagnosticRecords.reportStatus,
        uhid: employees.uhid,
        empCode: employees.empCode,
        fullName: employees.fullName,
        agencyName: agencies.name,
      })
      .from(diagnosticRecords)
      .innerJoin(employees, eq(diagnosticRecords.employeeId, employees.id))
      .leftJoin(agencies, eq(employees.agencyId, agencies.id))
      .where(and(eq(diagnosticRecords.campId, campId), eq(diagnosticRecords.station, stn)))
      .orderBy(desc(diagnosticRecords.createdAt));
    // Only the latest result per employee counts.
    const seen = new Set<string>();
    return rows.filter((r) => {
      if (seen.has(r.employeeId)) return false;
      seen.add(r.employeeId);
      return r.reportStatus === "REPORT_PENDING";
    });
  } catch (err: unknown) {
    console.error("getPendingReports error:", err);
    return [];
  }
}

/**
 * Bulk Report Upload (owner 16-12-2026): EVERY checked-in person of the camp for one desk, so a report also finds
 * people who did the test on camp day but whose result was never saved at the desk (walk-ins / test not in the list).
 * state: "pending" = waiting for its report · "none" = no result yet · "done" = already has its report.
 */
export async function getBulkCandidates(campId: string, station: Station) {
  try {
    const stn = await assertDiagnosticDesk(station);
    await requireStationRead(stn, campId);
    const people = await db
      .select({ employeeId: employees.id, empCode: employees.empCode, fullName: employees.fullName, uhid: employees.uhid, agencyName: agencies.name, checkedInAt: employees.checkedInAt, status: employees.checkInStatus })
      .from(employees).leftJoin(agencies, eq(employees.agencyId, agencies.id))
      .where(eq(employees.campId, campId));
    const recs = await db
      .select({ id: diagnosticRecords.id, employeeId: diagnosticRecords.employeeId, reportStatus: diagnosticRecords.reportStatus })
      .from(diagnosticRecords)
      .where(and(eq(diagnosticRecords.campId, campId), eq(diagnosticRecords.station, stn)))
      .orderBy(desc(diagnosticRecords.createdAt));
    const latest = new Map<string, (typeof recs)[number]>();
    for (const r of recs) if (!latest.has(r.employeeId)) latest.set(r.employeeId, r);
    return people
      .filter((p) => p.checkedInAt || p.status === "CHECKED_IN")
      .map((p) => {
        const r = latest.get(p.employeeId);
        return { ...p, recordId: r?.id ?? null, state: (!r ? "none" : r.reportStatus === "REPORT_PENDING" ? "pending" : "done") as "none" | "pending" | "done" };
      });
  } catch (err: unknown) {
    console.error("getBulkCandidates error:", err);
    return [];
  }
}

/**
 * Owner 18-12-2026: the same folder selected again → files already uploaded (same SHA-256 fingerprint, same station,
 * these camps) are found BEFORE reading them. Returns fingerprint → employee only (no names); the screen skips a file
 * only when that employee's report is also already saved (an interrupted upload is read and sent again).
 */
export async function getAlreadyUploadedFiles(campIds: string[], station: string, hashes: string[]) {
  try {
    const stn = await assertStation(station);
    const camps = Array.from(new Set((campIds ?? []).map(String))).slice(0, 50);
    const shas = Array.from(new Set((hashes ?? []).map(String).filter((h) => /^[0-9a-f]{64}$/.test(h)))).slice(0, 5000);
    if (!camps.length || !shas.length) return [] as { sha: string; employeeId: string }[];
    for (const c of camps) await requireStationRead(stn, c);
    const rows = await db
      .select({ sha: files.sha256, employeeId: files.employeeId })
      .from(files)
      .where(and(inArray(files.campId, camps), inArray(files.sha256, shas), eq(files.station, stn), eq(files.status, "ACTIVE"), inArray(files.kind, ["LAB_REPORT", "DIAGNOSTIC_REPORT"])));
    return rows.filter((r): r is { sha: string; employeeId: string } => Boolean(r.employeeId));
  } catch {
    return [] as { sha: string; employeeId: string }[];
  }
}

/**
 * Report for a test done on camp day whose result was never saved at the desk (owner 16-12-2026): creates the
 * result from the report (findings from the report or "As per attached report"), marks the desk done and, when
 * the test was not in the person's list, adds it as an extra test with the reason logged. Same desk permission
 * and signed-report lock as attaching a report; never overwrites an existing result.
 */
export async function saveReportForUnrecordedTest(params: {
  campId: string;
  employeeId: string;
  station: Station;
  fileIds: string[];
  findingsSummary: string;
  identityMismatch?: boolean;
  identityMismatchNote?: string;
  identityConfirmed?: boolean;
}) {
  try {
    const stn = await assertDiagnosticDesk(params.station);
    if (stn === "PATHOLOGY_LAB") throw new ValidationError("Lab results are saved through the lab reading, not here.");
    if (stn.startsWith("DESK_") && ((await loadDesk(stn))?.fields ?? []).some((fl) => fl.type !== "upload" && fl.required)) {
      throw new ValidationError("This desk needs its values entered at the desk – a report file alone cannot fill them.");
    }
    const { user } = await requireStationWrite(stn, params.campId);
    await assertEmployeeInCamp(user, params.employeeId, params.campId);
    if (await isFinalReviewLocked(params.employeeId)) throw new ValidationError("The final report is already signed. A Super Admin must reopen it before files can change.");
    if (!params.fileIds?.length) throw new ValidationError("Attach at least one report file.");
    const emp = (await db.select().from(employees).where(and(eq(employees.id, params.employeeId), eq(employees.campId, params.campId))).limit(1))[0];
    if (!emp || !(emp.checkedInAt || emp.checkInStatus === "CHECKED_IN")) throw new ValidationError("This person is not checked in at this camp – add them at reception first.");
    const existing = (await db.select({ id: diagnosticRecords.id, rs: diagnosticRecords.reportStatus }).from(diagnosticRecords)
      .where(and(eq(diagnosticRecords.employeeId, params.employeeId), eq(diagnosticRecords.campId, params.campId), eq(diagnosticRecords.station, stn)))
      .orderBy(desc(diagnosticRecords.createdAt)).limit(1))[0];
    if (existing) throw new ValidationError(existing.rs === "REPORT_PENDING" ? "A result is already waiting for its report – attach it there." : "This person already has a result at this desk – nothing is overwritten.");
    const identityNote = identityNoteAfterCheck(user, params.identityMismatch, params.identityMismatchNote, params.identityConfirmed);
    const findings = String(params.findingsSummary || "").trim() || "As per attached report";

    // the camp's test for this desk (snapshot first, then the live list)
    const cfg = await getCampServiceConfig(params.campId);
    const svc = cfg.services.find((x) => x.station === stn) ?? (await db.select().from(services).where(eq(services.station, stn as never)).limit(1))[0];
    if (!svc) throw new ValidationError("No test is set up for this desk.");
    const current = visitTests(emp.assignedServiceIds, cfg.serviceIds, cfg.optionalServiceIds);
    const addTest = !current.includes(svc.id);
    const recordId = `dr_${nanoid(12)}`;

    await withTransaction(async (tx) => {
      await tx.insert(diagnosticRecords).values({
        id: recordId, employeeId: params.employeeId, campId: params.campId, serviceId: svc.id, serviceCode: svc.code, station: stn,
        structuredData: {}, findingsSummary: findings, reportStatus: "COMPLETE", capturedAfterCamp: true, enteredBy: user.name,
        ...(params.identityMismatch ? { identityMismatch: true, identityMismatchNote: identityNote } : {}),
      });
      await linkFilesToRecord(tx, params.fileIds, { recordId, employeeId: params.employeeId, campId: params.campId, station: stn });
      const chk = (await tx.select({ id: stationChecklist.id }).from(stationChecklist)
        .where(and(eq(stationChecklist.employeeId, params.employeeId), eq(stationChecklist.campId, params.campId), eq(stationChecklist.station, stn))).limit(1))[0];
      if (chk) await tx.update(stationChecklist).set({ status: "COMPLETED", arrivalStatus: "COMPLETED", completedAt: new Date(), completedBy: user.name }).where(eq(stationChecklist.id, chk.id));
      else await tx.insert(stationChecklist).values({ id: `chk_${nanoid(10)}`, employeeId: params.employeeId, campId: params.campId, station: stn, status: "COMPLETED", arrivalStatus: "COMPLETED", arrivedAt: new Date(), completedAt: new Date(), completedBy: user.name, isLocked: false });
      if (addTest) {
        await tx.update(employees).set({ assignedServiceIds: [...current, svc.id] }).where(eq(employees.id, params.employeeId));
        await tx.insert(visitTestChanges).values({ id: `vtc_${nanoid(10)}`, employeeId: params.employeeId, campId: params.campId, serviceId: svc.id, action: "ADD", source: user.role === "SUPER_ADMIN" ? "SUPER_ADMIN" : "COORDINATOR", isExtra: !(emp.plannedServiceIds ?? cfg.serviceIds).includes(svc.id), reason: "Test done on camp day; report added later (bulk upload)", byUserId: user.id, byName: user.name });
      }
    });
    await writeAudit(user, {
      action: "DIAGNOSTIC_REPORT_ADDED_UNRECORDED",
      entityType: "DIAGNOSTIC_RECORD",
      entityId: recordId,
      newState: { employeeId: params.employeeId, campId: params.campId, station: stn, files: params.fileIds, findingsSummary: findings, testAdded: addTest ? svc.code : null },
    });
    revalidatePath("/diagnostics");
    revalidatePath("/doctor/office");
    return { success: true, testAdded: addTest };
  } catch (err: unknown) {
    return { success: false, error: toActionError(err) };
  }
}

/** Latest result at a desk for one employee, with its files (metadata only, never content). */
export async function getStationRecord(
  employeeId: string,
  campId: string,
  station: Station
) {
  try {
    const stn = await assertStation(station, { allowInactive: true });
    const { user } = await requireStationRead(stn, campId);
    await assertEmployeeInCamp(user, employeeId, campId);
    const record = (
      await db
        .select({
          id: diagnosticRecords.id,
          findingsSummary: diagnosticRecords.findingsSummary,
          isAbnormal: diagnosticRecords.isAbnormal,
          reportStatus: diagnosticRecords.reportStatus,
          enteredBy: diagnosticRecords.enteredBy,
          createdAt: diagnosticRecords.createdAt,
          structuredData: diagnosticRecords.structuredData,
          abnormalKeys: diagnosticRecords.abnormalKeys,
        })
        .from(diagnosticRecords)
        .where(
          and(
            eq(diagnosticRecords.employeeId, employeeId),
            eq(diagnosticRecords.campId, campId),
            eq(diagnosticRecords.station, stn)
          )
        )
        .orderBy(desc(diagnosticRecords.createdAt))
        .limit(1)
    )[0];
    if (!record) return null;
    return { record, files: await filesForRecords([record.id]), finalReviewLocked: await isFinalReviewLocked(employeeId) };
  } catch (err: unknown) {
    console.error("getStationRecord error:", err);
    return null;
  }
}

async function loadRecordForChange(recordId: string, opts?: { attachPending?: boolean }) {
  const rec = (await db.select().from(diagnosticRecords).where(eq(diagnosticRecords.id, recordId)).limit(1))[0];
  if (!rec) throw new ValidationError("Result not found.");
  const stn = await assertDiagnosticDesk(rec.station);
  // Same desk role or coordinator (owner decision 25-11-2026).
  const { user } = await requireStationWrite(stn, rec.campId);
  await assertEmployeeInCamp(user, rec.employeeId, rec.campId);
  let afterSignoff = false;
  if (await isFinalReviewLocked(rec.employeeId)) {
    // owner 18-12-2026: the vendor report the Super Admin allowed to follow ("Reports as attached") may still be
    // attached to its pending result after the sign-off – nothing else changes.
    const follows = opts?.attachPending && rec.reportStatus === "REPORT_PENDING" ? await reportFollowsStations(rec.campId) : new Set<string>();
    if (!follows.has(rec.station)) throw new ValidationError("The final report is already signed. A Super Admin must reopen it before files can change.");
    afterSignoff = true;
  }
  return { rec, user, stn, afterSignoff };
}

/** Attach the report file(s) and findings to a test that was marked "done, report later". */
export async function attachDiagnosticReport(params: {
  recordId: string;
  fileIds: string[];
  findingsSummary: string;
  isAbnormal?: boolean;
  /** Phase 3C: ["findingsSummary"] when the findings are still the pre-filled template. */
  templateFields?: string[];
  /** The attached report's name did not match the patient (checked on this device). */
  identityMismatch?: boolean;
  identityMismatchNote?: string;
  identityConfirmed?: boolean;
}) {
  try {
    const { rec, user, stn, afterSignoff } = await loadRecordForChange(params.recordId, { attachPending: true });
    if (rec.reportStatus !== "REPORT_PENDING") throw new ValidationError("This result already has its report.");
    const identityNote = identityNoteAfterCheck(user, params.identityMismatch, params.identityMismatchNote, params.identityConfirmed);
    if (!params.fileIds?.length) throw new ValidationError("Attach at least one report file or photo.");
    const findings = String(params.findingsSummary || "").trim();
    // Desks added in settings carry their result in their own fields; findings are optional there.
    if (!findings && !stn.startsWith("DESK_")) throw new ValidationError("Enter the findings for this report.");

    await withTransaction(async (tx) => {
      await linkFilesToRecord(tx, params.fileIds, { recordId: rec.id, employeeId: rec.employeeId, campId: rec.campId, station: stn });
      await tx
        .update(diagnosticRecords)
        .set({
          reportStatus: "COMPLETE",
          findingsSummary: findings,
          // A desk's own abnormal answers (saved earlier) stay flagged.
          isAbnormal: Boolean(params.isAbnormal) || (stn.startsWith("DESK_") && (rec.abnormalKeys ?? []).length > 0),
          capturedAfterCamp: true,
          templateFields: TEMPLATE_STATIONS.has(stn) ? cleanTemplateFields(stn as TemplateDesk, params.templateFields) : [],
          ...(params.identityMismatch ? { identityMismatch: true, identityMismatchNote: identityNote } : {}),
          // attached after the sign-off: the summary keeps "Reports as attached"; a report that does not look normal
          // is flagged for the Office Doctor to review
          ...(afterSignoff
            ? { structuredData: { ...((rec.structuredData ?? {}) as Record<string, unknown>), attachedAfterSignoff: true, attachedAfterSignoffAt: new Date().toISOString(), needsDoctorReview: Boolean(params.isAbnormal) || looksAbnormal(findings) } }
            : {}),
          updatedAt: new Date(),
        })
        .where(eq(diagnosticRecords.id, rec.id));
    });

    await writeAudit(user, {
      action: afterSignoff ? "REPORT_ATTACHED_AFTER_SIGNOFF" : "DIAGNOSTIC_REPORT_ATTACHED",
      entityType: "DIAGNOSTIC_RECORD",
      entityId: rec.id,
      previousState: { reportStatus: rec.reportStatus, findingsSummary: rec.findingsSummary },
      newState: { reportStatus: "COMPLETE", findingsSummary: findings, isAbnormal: Boolean(params.isAbnormal), files: params.fileIds, templateFields: TEMPLATE_STATIONS.has(stn) ? cleanTemplateFields(stn as TemplateDesk, params.templateFields) : [] },
    });
    revalidatePath("/diagnostics");
    revalidatePath("/doctor/office");
    return { success: true };
  } catch (err: unknown) {
    return { success: false, error: toActionError(err) };
  }
}

/** Replace a wrong file. The old file is kept (marked REPLACED) with the reason. */
export async function replaceDiagnosticFile(params: { recordId: string; oldFileId: string; newFileId: string; reason: string }) {
  try {
    const { rec, user, stn } = await loadRecordForChange(params.recordId);
    const reason = String(params.reason || "").trim();
    if (!reason) throw new ValidationError("Enter the reason for replacing the file.");
    const old = (await db.select().from(files).where(eq(files.id, params.oldFileId)).limit(1))[0];
    if (!old || old.entityType !== "DIAGNOSTIC_RECORD" || old.entityId !== rec.id || old.status !== "ACTIVE") {
      throw new ValidationError("The file to replace was not found on this result.");
    }

    await withTransaction(async (tx) => {
      await linkFilesToRecord(tx, [params.newFileId], { recordId: rec.id, employeeId: rec.employeeId, campId: rec.campId, station: stn });
      await tx
        .update(files)
        .set({ status: "REPLACED", replacedByFileId: params.newFileId, replaceReason: reason, replacedAt: new Date(), replacedBy: user.name })
        .where(eq(files.id, old.id));
      await tx.update(diagnosticRecords).set({ updatedAt: new Date() }).where(eq(diagnosticRecords.id, rec.id));
    });

    await writeAudit(user, {
      action: "DIAGNOSTIC_FILE_REPLACED",
      entityType: "DIAGNOSTIC_RECORD",
      entityId: rec.id,
      previousState: { fileId: old.id, name: old.originalName, sha256: old.sha256 },
      newState: { fileId: params.newFileId, reason },
    });
    revalidatePath("/diagnostics");
    revalidatePath("/doctor/office");
    return { success: true };
  } catch (err: unknown) {
    return { success: false, error: toActionError(err) };
  }
}

/** The camp's Peak Flow (PFR) test: its ids and the desk that does it (camp setup first, then the catalogue). */
async function pfrSetup(campId: string) {
  const [config, live] = await Promise.all([
    getCampServiceConfig(campId),
    db.select({ id: services.id, station: services.station }).from(services).where(eq(services.code, PFR_CODE)),
  ]);
  const snap = config.services.find((x) => x.code === PFR_CODE);
  return {
    config,
    ids: new Set([...live.map((x) => x.id), ...config.services.filter((x) => x.code === PFR_CODE).map((x) => x.id)]),
    station: (snap?.station ?? live[0]?.station ?? "SPIROMETRY_PFT") as string,
  };
}

/** Tests at a desk other than Peak Flow (e.g. spirometry at the PFT desk). */
async function otherTestIdsAt(station: string, snapshot: { id: string; code: string; station: string }[]): Promise<Set<string>> {
  const live = await db.select({ id: services.id, code: services.code }).from(services).where(eq(services.station, station as typeof services.$inferSelect.station));
  return new Set([...live, ...snapshot.filter((x) => x.station === station)].filter((x) => x.code !== PFR_CODE).map((x) => x.id));
}

/** Does this person have a test at this desk besides Peak Flow? (No → the PFR value alone completes the desk.) */
async function hasOtherTestAt(employeeId: string, campId: string, station: string): Promise<boolean> {
  const [cfg, emp] = await Promise.all([
    getCampServiceConfig(campId),
    db.select({ a: employees.assignedServiceIds }).from(employees).where(eq(employees.id, employeeId)).limit(1),
  ]);
  const other = await otherTestIdsAt(station, cfg.services);
  return visitTests(emp[0]?.a, cfg.serviceIds, cfg.optionalServiceIds).some((id) => other.has(id));
}
