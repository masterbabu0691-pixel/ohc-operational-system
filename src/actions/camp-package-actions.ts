"use server";
// Package change → running camp (owner decisions 04-12-2026). Coordinator / Admin / Super Admin see what changed
// in the client's package since the camp was created and apply it, choosing who gets an added test.
import { and, eq, isNull, ne } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { db } from "@/db";
import { camps } from "@/db/schema";
import { assertCampAccess, assertClientAccess, requireUser } from "@/lib/authz";
import { writeAudit } from "@/lib/audit";
import { applyPackageToCamp, campPackageDiff, type PackageScope } from "@/lib/camp-package-update";
import { COORDINATOR_ROLES } from "@/lib/policy";
import { ValidationError, toActionError } from "@/lib/action-errors";

export async function getCampPackageDiff(campId: string) {
  try {
    const user = await requireUser(COORDINATOR_ROLES);
    await assertCampAccess(user, campId);
    return { diff: await campPackageDiff(campId) };
  } catch (err) {
    return { error: toActionError(err) } as const;
  }
}

/** After a package change in Client Manager: the client's running camps whose tests differ from the package now. */
export async function getClientRunningCampDiffs(clientId: string) {
  try {
    const user = await requireUser(COORDINATOR_ROLES);
    assertClientAccess(user, clientId);
    const running = await db
      .select({ id: camps.id })
      .from(camps)
      .where(and(eq(camps.clientId, clientId), isNull(camps.deletedAt), isNull(camps.completedAt), ne(camps.status, "ARCHIVED"), ne(camps.status, "COMPLETED")));
    const out = [];
    for (const c of running) {
      const d = await campPackageDiff(c.id);
      if (d.changed) out.push(d);
    }
    return { camps: out };
  } catch (err) {
    return { error: toActionError(err) } as const;
  }
}

export async function applyCampPackage(input: { campId: string; scope: PackageScope }) {
  try {
    const user = await requireUser(COORDINATOR_ROLES);
    await assertCampAccess(user, input.campId);
    if (!["upcoming_onsite", "everyone", "past_only"].includes(input.scope)) throw new ValidationError("Choose who gets the new test(s).");
    const r = await applyPackageToCamp(user, input.campId, input.scope);
    await writeAudit(user, {
      action: "CAMP_PACKAGE_APPLIED",
      entityType: "CAMP",
      entityId: input.campId,
      newState: {
        scope: input.scope,
        added: r.diff.addedForEveryone.map((x) => x.name),
        addedSelectedOnly: r.diff.addedSelectedOnly.map((x) => x.name),
        removed: r.diff.removed.map((x) => x.name),
        changedPeople: r.changedPeople,
        desksAdded: r.desksAdded,
        desksRemoved: r.desksRemoved,
      },
    });
    revalidatePath("/coordinator");
    revalidatePath("/reception");
    return { success: true as const, changedPeople: r.changedPeople, desksAdded: r.desksAdded, desksRemoved: r.desksRemoved };
  } catch (err) {
    return { success: false as const, error: toActionError(err) };
  }
}
