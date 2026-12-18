// src/actions/doctor-actions.ts
// Legacy combined doctor desk (/doctor), used by the DOCTOR_EXAMINER role.
"use server";

import { db } from "@/db";
import { employees, agencies, diagnosticRecords, doctorReviews, stationChecklist } from "@/db/schema";
import { eq, and, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { nanoid } from "nanoid";
import { assertCampAccess, assertEmployeeInCamp, clinicianDisplayName, requireUser } from "@/lib/authz";
import { writeAudit } from "@/lib/audit";
import { DOCTOR_ROLES, OVERSIGHT_READ_ROLES, SIGNING_DOCTOR_ROLES } from "@/lib/policy";
import { ValidationError, cleanText, toActionError } from "@/lib/action-errors";
import { SIGNED_REPORT_LOCKED_MESSAGE, isSignedReportReopenedSince } from "@/lib/signed-records";
import { diagnosticListColumns } from "@/lib/diagnostic-files";
import { pendingReportStations } from "@/lib/diagnostic-files";
import { labPendingText, labTestStates } from "@/lib/lab-pending";

/**
 * Office Doctor sign-off queue (one-screen cockpit, 26-11-2026): checked-in patients with whether
 * their final report is signed. Light on purpose: no review contents, no signatures.
 */
export async function getSignOffQueue(campId: string) {
  try {
    const user = await requireUser([...SIGNING_DOCTOR_ROLES, ...OVERSIGHT_READ_ROLES]);
    await assertCampAccess(user, campId);
    return await db
      .select({
        id: employees.id,
        uhid: employees.uhid,
        empCode: employees.empCode,
        fullName: employees.fullName,
        age: employees.age,
        gender: employees.gender,
        agencyName: agencies.name,
        isSigned: sql<boolean>`coalesce(${doctorReviews.isSigned}, false)`,
        fitnessStatus: doctorReviews.fitnessStatus,
      })
      .from(employees)
      .leftJoin(agencies, eq(employees.agencyId, agencies.id))
      .leftJoin(doctorReviews, eq(doctorReviews.employeeId, employees.id))
      .where(and(eq(employees.campId, campId), eq(employees.checkInStatus, "CHECKED_IN")))
      .orderBy(employees.uhid);
  } catch (err: unknown) {
    console.error("getSignOffQueue error:", err);
    return [];
  }
}

// 1. Get Doctor Review Queue with diagnostic status
export async function getDoctorQueue(campId: string) {
  try {
    const user = await requireUser([...DOCTOR_ROLES, ...OVERSIGHT_READ_ROLES]);
    await assertCampAccess(user, campId);

    const list = await db
      .select({
        employeeId: employees.id,
        uhid: employees.uhid,
        empCode: employees.empCode,
        fullName: employees.fullName,
        age: employees.age,
        gender: employees.gender,
        department: employees.department,
        designation: employees.designation,
        bloodGroup: employees.bloodGroup,
        clientId: employees.clientId,
      })
      .from(employees)
      .where(and(eq(employees.campId, campId), eq(employees.checkInStatus, "CHECKED_IN")))
      .orderBy(employees.uhid);

    const reviews = await db.select().from(doctorReviews).where(eq(doctorReviews.campId, campId));
    const reviewMap = new Map(reviews.map((r) => [r.employeeId, r]));

    return list.map((emp) => ({
      ...emp,
      review: reviewMap.get(emp.employeeId) || null,
      isCertified: Boolean(reviewMap.get(emp.employeeId)?.isSigned),
    }));
  } catch (err: unknown) {
    console.error("Error fetching doctor queue:", err);
    return [];
  }
}

// 2. Fetch all diagnostic records for a specific employee
export async function getEmployeeClinicalSummary(employeeId: string, campId: string) {
  try {
    const user = await requireUser([...DOCTOR_ROLES, ...OVERSIGHT_READ_ROLES]);
    await assertEmployeeInCamp(user, employeeId, campId);
    return await db
      .select(diagnosticListColumns)
      .from(diagnosticRecords)
      .where(and(eq(diagnosticRecords.employeeId, employeeId), eq(diagnosticRecords.campId, campId)));
  } catch (err) {
    console.error("Error fetching clinical summary:", err);
    return [];
  }
}

// 3. Save Doctor Fitness Review & Sign-Off (identity always from the signed-in doctor)
export async function saveDoctorReview(formData: {
  employeeId: string;
  campId: string;
  /** Ignored: identity comes from the signed-in doctor's account. */
  doctorName?: string;
  /** Ignored: registration number comes from the signed-in doctor's account. */
  doctorRegNo?: string;
  fitnessStatus: "FIT" | "UNFIT" | "TEMPORARILY_UNFIT_FOLLOW_UP";
  followUpDate?: string;
  clinicalNotes?: string;
  systemicExam: Record<string, string>;
  recommendations?: string;
  signatureDataUrl?: string;
}) {
  try {
    const user = await requireUser(SIGNING_DOCTOR_ROLES);
    await assertEmployeeInCamp(user, formData.employeeId, formData.campId);

    if (!user.registrationNumber) {
      throw new ValidationError(
        "Your account has no medical registration number. An administrator must add it before you can sign fitness certificates."
      );
    }
    if (!["FIT", "UNFIT", "TEMPORARILY_UNFIT_FOLLOW_UP"].includes(formData.fitnessStatus)) {
      throw new ValidationError("Select a fitness determination.");
    }
    if (formData.fitnessStatus === "TEMPORARILY_UNFIT_FOLLOW_UP" && !formData.followUpDate) {
      throw new ValidationError("A follow-up date is required for Temporarily Unfit.");
    }
    // owner 18-12-2026: blood / urine collected = lab done → every lab test needs a result or "Not processed"
    {
      const lab = (await labTestStates(formData.campId, [formData.employeeId])).get(formData.employeeId);
      const text = labPendingText(lab);
      if (text) throw new ValidationError(`${text}. Upload the lab result, or mark the test "Not processed" (with a reason) before signing.`);
    }
    // Phase 3A: every report file must be attached before the final sign-off.
    const pendingReports = await pendingReportStations(formData.employeeId, formData.campId);
    if (pendingReports.length) {
      throw new ValidationError(
        `Report(s) still pending: ${pendingReports.map((s) => s.replace(/_/g, " ")).join(", ")}. Attach them at the desk before signing.`
      );
    }

    const doctorName = clinicianDisplayName(user);
    const doctorRegNo = user.registrationCouncil
      ? `${user.registrationNumber} (${user.registrationCouncil})`
      : user.registrationNumber;

    const values = {
      doctorId: user.id,
      doctorName,
      doctorRegNo,
      fitnessStatus: formData.fitnessStatus,
      followUpDate: formData.followUpDate || null,
      clinicalNotes: cleanText(formData.clinicalNotes),
      systemicExamination: formData.systemicExam,
      recommendations: cleanText(formData.recommendations),
      doctorSignatureUrl: formData.signatureDataUrl || null,
      isSigned: true,
      // Database clock (not the app server's) so it compares reliably with audit timestamps.
      signedAt: sql`now()`,
    };

    // TODO(Phase 5): versioned reviews; the previous signed review is preserved in the audit log.
    const previousReview = (
      await db.select().from(doctorReviews).where(eq(doctorReviews.employeeId, formData.employeeId)).limit(1)
    )[0];

    // A signed report cannot be silently re-signed: a Super Admin must reopen it first.
    if (previousReview?.isSigned && !(await isSignedReportReopenedSince(formData.employeeId, previousReview.signedAt))) {
      throw new ValidationError(SIGNED_REPORT_LOCKED_MESSAGE);
    }

    await db
      .insert(doctorReviews)
      .values({ id: `rev_${nanoid(10)}`, employeeId: formData.employeeId, campId: formData.campId, ...values })
      .onConflictDoUpdate({ target: doctorReviews.employeeId, set: { ...values, campId: formData.campId } });

    await db
      .update(stationChecklist)
      .set({ status: "COMPLETED", arrivalStatus: "COMPLETED", isLocked: true, completedAt: new Date(), completedBy: doctorName })
      .where(
        and(
          eq(stationChecklist.employeeId, formData.employeeId),
          eq(stationChecklist.campId, formData.campId),
          eq(stationChecklist.station, "DOCTOR_EXAMINATION")
        )
      );

    await writeAudit(user, {
      action: previousReview ? "FITNESS_REVIEW_AMENDED" : "FITNESS_REVIEW_SIGNED",
      entityType: "EMPLOYEE",
      entityId: formData.employeeId,
      previousState: previousReview
        ? { ...previousReview, doctorSignatureUrl: previousReview.doctorSignatureUrl ? "[signature image]" : null }
        : null,
      newState: {
        ...values,
        signedAt: undefined,
        doctorSignatureUrl: values.doctorSignatureUrl ? "[signature image]" : null,
      },
    });

    revalidatePath("/doctor");
    return { success: true, doctorName, doctorRegNo };
  } catch (error: unknown) {
    return { success: false, error: toActionError(error) };
  }
}
