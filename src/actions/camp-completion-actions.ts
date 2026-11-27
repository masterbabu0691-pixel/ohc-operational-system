// src/actions/camp-completion-actions.ts
"use server";
// Camp Coordinator's "camp completed – data verified" sign-off (owner decision 27-11-2026).
// Open items must be explained in a note; only a Super Admin can reopen it. Audited.
import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { db } from "@/db";
import { camps } from "@/db/schema";
import { assertCampAccess, requireUser } from "@/lib/authz";
import { writeAudit } from "@/lib/audit";
import { COORDINATOR_ROLES, OVERSIGHT_READ_ROLES } from "@/lib/policy";
import { ValidationError, cleanText, toActionError } from "@/lib/action-errors";
import { campCheck, openItems } from "@/lib/camp-completion";

export async function getCampCompletion(campId: string) {
  try {
    const user = await requireUser(OVERSIGHT_READ_ROLES);
    await assertCampAccess(user, campId);
    const c = (
      await db
        .select({ at: camps.completedAt, by: camps.completedByName, note: camps.completionNote, snap: camps.completionSnapshot })
        .from(camps)
        .where(eq(camps.id, campId))
        .limit(1)
    )[0];
    return {
      completed: c?.at ? { at: c.at, by: c.by, note: c.note, snapshot: c.snap } : null,
      check: await campCheck(campId),
      canComplete: COORDINATOR_ROLES.includes(user.role),
      canReopen: user.role === "SUPER_ADMIN",
    };
  } catch {
    return null;
  }
}

export async function completeCamp(params: { campId: string; note?: string }) {
  try {
    const user = await requireUser(COORDINATOR_ROLES);
    await assertCampAccess(user, params.campId);
    const already = (await db.select({ at: camps.completedAt }).from(camps).where(eq(camps.id, params.campId)).limit(1))[0];
    if (already?.at) throw new ValidationError("This camp is already marked complete.");
    const check = await campCheck(params.campId);
    const note = cleanText(params.note);
    if (openItems(check) > 0 && !note) {
      throw new ValidationError("Some items are still open. Write a note explaining them before completing the camp.");
    }
    await db
      .update(camps)
      .set({
        completedAt: new Date(),
        completedById: user.id,
        completedByName: user.name,
        completionNote: note,
        completionSnapshot: check as unknown as Record<string, number>,
      })
      .where(eq(camps.id, params.campId));
    await writeAudit(user, { action: "CAMP_COMPLETED", entityType: "CAMP", entityId: params.campId, newState: { ...check, note } });
    revalidatePath("/coordinator");
    return { success: true };
  } catch (err: unknown) {
    return { success: false, error: toActionError(err) };
  }
}

export async function reopenCampCompletion(params: { campId: string; reason: string }) {
  try {
    const user = await requireUser(["SUPER_ADMIN"]);
    await assertCampAccess(user, params.campId);
    const reason = cleanText(params.reason);
    if (!reason) throw new ValidationError("Give a reason for reopening the camp.");
    const before = (await db.select().from(camps).where(eq(camps.id, params.campId)).limit(1))[0];
    if (!before?.completedAt) throw new ValidationError("This camp is not marked complete.");
    await db
      .update(camps)
      .set({ completedAt: null, completedById: null, completedByName: null, completionNote: null, completionSnapshot: null })
      .where(eq(camps.id, params.campId));
    await writeAudit(user, {
      action: "CAMP_COMPLETION_REOPENED",
      entityType: "CAMP",
      entityId: params.campId,
      previousState: { completedAt: before.completedAt, by: before.completedByName, note: before.completionNote, snapshot: before.completionSnapshot },
      newState: { reason },
    });
    revalidatePath("/coordinator");
    return { success: true };
  } catch (err: unknown) {
    return { success: false, error: toActionError(err) };
  }
}
