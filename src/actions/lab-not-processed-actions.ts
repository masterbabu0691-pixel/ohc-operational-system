// src/actions/lab-not-processed-actions.ts
// "Not processed" lab tests (owner 18-12-2026): sample collected but the lab could not run a test (insufficient /
// haemolysed …). Per test or the whole lab, with a reason. Allowed for the Super Admin and users the Super Admin
// gave the right "Mark lab not processed" (Staff & Security). Prints blank; reason kept + audit log.
"use server";

import { and, eq, inArray } from "drizzle-orm";
import { nanoid } from "nanoid";
import { db } from "@/db";
import { employees, labNotProcessed } from "@/db/schema";
import { assertCampAccess, requireUser, requireUserOrPermission } from "@/lib/authz";
import { writeAudit } from "@/lib/audit";
import { ValidationError, toActionError } from "@/lib/action-errors";
import { NOT_PROCESSED_REASONS, labTestStates } from "@/lib/lab-pending";

const PERMISSION = "lab_not_processed";

/** The person's lab tests with their status + whether this user may mark "Not processed". */
export async function getLabTestStatesFor(employeeId: string, campId: string) {
  try {
    const user = await requireUser();
    await assertCampAccess(user, campId);
    const emp = (await db.select({ id: employees.id }).from(employees).where(and(eq(employees.id, employeeId), eq(employees.campId, campId))).limit(1))[0];
    if (!emp) throw new ValidationError("Employee not found in this camp.");
    const tests = (await labTestStates(campId, [employeeId])).get(employeeId) ?? [];
    const canMark = user.role === "SUPER_ADMIN" || user.extraPermissions.includes(PERMISSION);
    return { success: true as const, tests, canMark, reasons: [...NOT_PROCESSED_REASONS] };
  } catch (err) {
    return { success: false as const, error: toActionError(err), tests: [], canMark: false, reasons: [] as string[] };
  }
}

export async function markLabNotProcessed(params: { employeeId: string; campId: string; testKeys: string[]; reason: string; note?: string }) {
  try {
    const user = await requireUserOrPermission([], PERMISSION);
    await assertCampAccess(user, params.campId);
    const reason = String(params.reason ?? "").trim();
    const note = String(params.note ?? "").trim().slice(0, 300);
    if (!(NOT_PROCESSED_REASONS as readonly string[]).includes(reason)) throw new ValidationError("Choose the reason.");
    if (reason === "Other" && note.length < 3) throw new ValidationError("Write the reason.");
    const states = (await labTestStates(params.campId, [params.employeeId])).get(params.employeeId) ?? [];
    const wanted = new Set((params.testKeys ?? []).map(String));
    const pick = states.filter((s) => wanted.has(s.key));
    if (!pick.length) throw new ValidationError("Choose the test(s).");
    const hasResult = pick.filter((s) => s.status === "done");
    if (hasResult.length) throw new ValidationError(`Already has a result: ${hasResult.map((s) => s.name).join(", ")} – nothing to mark.`);
    const name = user.name;
    for (const s of pick) {
      await db
        .insert(labNotProcessed)
        .values({ id: `lnp_${nanoid(12)}`, employeeId: params.employeeId, campId: params.campId, testKey: s.key, testName: s.name, reason, note: note || null, byId: user.id, byName: name })
        .onConflictDoUpdate({ target: [labNotProcessed.employeeId, labNotProcessed.testKey], set: { reason, note: note || null, byId: user.id, byName: name, createdAt: new Date() } });
    }
    await writeAudit(user, { action: "LAB_NOT_PROCESSED_MARKED", entityType: "EMPLOYEE", entityId: params.employeeId, newState: { campId: params.campId, tests: pick.map((s) => s.name), reason, note } });
    return { success: true as const, marked: pick.length };
  } catch (err) {
    return { success: false as const, error: toActionError(err) };
  }
}

/** Undo (e.g. the result came after all). */
export async function clearLabNotProcessed(params: { employeeId: string; campId: string; testKeys: string[] }) {
  try {
    const user = await requireUserOrPermission([], PERMISSION);
    await assertCampAccess(user, params.campId);
    const keys = (params.testKeys ?? []).map(String);
    if (!keys.length) throw new ValidationError("Choose the test(s).");
    const removed = await db
      .delete(labNotProcessed)
      .where(and(eq(labNotProcessed.employeeId, params.employeeId), eq(labNotProcessed.campId, params.campId), inArray(labNotProcessed.testKey, keys)))
      .returning();
    await writeAudit(user, { action: "LAB_NOT_PROCESSED_CLEARED", entityType: "EMPLOYEE", entityId: params.employeeId, previousState: { marks: removed.map((r) => ({ test: r.testName, reason: r.reason, by: r.byName })) } });
    return { success: true as const, removed: removed.length };
  } catch (err) {
    return { success: false as const, error: toActionError(err) };
  }
}
