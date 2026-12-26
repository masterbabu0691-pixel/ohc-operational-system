// src/actions/final-lab-actions.ts
// "Final lab added – review" (owner 26-12-2026): a lab report saved after the doctor's sign-off (Super Admin /
// Admin) keeps the sign-off; the signing doctor confirms the new result with ONE click (abnormal values: the doctor
// ticks that they reviewed them). Until confirmed the person is not printable in the Print Centre.
"use server";

import { revalidatePath } from "next/cache";
import { assertCampAccess, requireUser } from "@/lib/authz";
import { writeAudit } from "@/lib/audit";
import { ValidationError, toActionError } from "@/lib/action-errors";
import { SIGNING_DOCTOR_ROLES } from "@/lib/policy";
import { FINAL_LAB_CONFIRMED, finalLabPending } from "@/lib/final-lab";

const CONFIRM_ROLES = [...SIGNING_DOCTOR_ROLES, "SUPER_ADMIN"] as const;

/** People of one camp waiting for the doctor to confirm a lab report added after sign-off. */
export async function getFinalLabReview(campId: string) {
  try {
    const user = await requireUser([...CONFIRM_ROLES, "ADMIN", "CAMP_COORDINATOR"]);
    await assertCampAccess(user, campId);
    const rows = await finalLabPending({ campIds: [campId] });
    return { success: true as const, rows, canConfirm: (CONFIRM_ROLES as readonly string[]).includes(user.role) };
  } catch (err) {
    return { success: false as const, error: toActionError(err), rows: [], canConfirm: false };
  }
}

/** One click: the doctor confirms the new lab result; the existing sign-off (date, serial, validity) stays. */
export async function confirmFinalLab(params: { employeeId: string; campId: string; reviewedAbnormal?: boolean; note?: string }) {
  try {
    const user = await requireUser([...CONFIRM_ROLES]);
    await assertCampAccess(user, params.campId);
    const row = (await finalLabPending({ employeeIds: [String(params.employeeId ?? "")] })).find((r) => r.campId === params.campId);
    if (!row) throw new ValidationError("Nothing to confirm – the lab report is already confirmed or was not added after sign-off.");
    if (row.abnormal && !params.reviewedAbnormal) throw new ValidationError("The new lab result has abnormal values – tick that you reviewed them (or reopen the sign-off to change the fitness).");
    await writeAudit(user, {
      action: FINAL_LAB_CONFIRMED,
      entityType: "EMPLOYEE",
      entityId: row.employeeId,
      newState: { campId: row.campId, recordId: row.recordId, interim: row.interim, abnormal: row.abnormal, abnormalKeys: row.abnormalKeys, note: String(params.note ?? "").trim().slice(0, 300) || null },
    });
    revalidatePath("/doctor/office");
    revalidatePath("/print-centre");
    return { success: true as const };
  } catch (err) {
    return { success: false as const, error: toActionError(err) };
  }
}
