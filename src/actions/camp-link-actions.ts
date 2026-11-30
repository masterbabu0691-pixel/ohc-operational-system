"use server";
// MAIN SYSTEM: a camp that is running on a camp server (zero-internet camp, owner 30-11-2026).
//  - getCampOfflineInfo: the notice shown on the camp's desk screens (since when, last data received).
//  - forceUnlockCamp: Super Admin only, when the camp laptop is lost / broken. The link is cancelled (that laptop
//    can no longer send) and the camp opens again online. Its UHID block is NOT returned (some numbers may have
//    been used on the laptop); work not yet sent from that laptop cannot arrive any more.
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { campOfflineLinks, camps } from "@/db/schema";
import { IS_CAMP_SERVER, assertCampAccess, forgetCachedCamp, requireUser } from "@/lib/authz";
import { writeAudit } from "@/lib/audit";
import { ValidationError, requireText, toActionError } from "@/lib/action-errors";

export async function getCampOfflineInfo(campId: string) {
  try {
    if (IS_CAMP_SERVER) return null; // on the camp server itself the camp is simply worked on
    const user = await requireUser();
    await assertCampAccess(user, campId);
    const c = (await db.select({ linkId: camps.offlineLinkId, since: camps.offlineSince }).from(camps).where(eq(camps.id, campId)).limit(1))[0];
    if (!c?.linkId) return null;
    const l = (await db.select().from(campOfflineLinks).where(eq(campOfflineLinks.id, c.linkId)).limit(1))[0];
    return {
      since: c.since ? c.since.toISOString() : null,
      linkedBy: l?.createdByName ?? "-",
      lastSyncAt: l?.lastSyncAt ? l.lastSyncAt.toISOString() : null,
      uhidFrom: l?.uhidFrom ?? null,
      uhidTo: l?.uhidTo ?? null,
      canForceUnlock: user.role === "SUPER_ADMIN",
    };
  } catch {
    return null;
  }
}

export async function forceUnlockCamp(campId: string, reasonText: string) {
  try {
    if (IS_CAMP_SERVER) throw new ValidationError("Unlock the camp on the main system.");
    const user = await requireUser(["SUPER_ADMIN"]);
    await assertCampAccess(user, campId);
    const reason = requireText(reasonText, "Reason");
    const c = (await db.select({ linkId: camps.offlineLinkId }).from(camps).where(eq(camps.id, campId)).limit(1))[0];
    if (!c?.linkId) throw new ValidationError("This camp is not on a camp server.");
    await db.update(campOfflineLinks).set({ status: "REVOKED", finishedAt: new Date(), finishedByName: user.name }).where(eq(campOfflineLinks.id, c.linkId));
    await db.update(camps).set({ offlineLinkId: null, offlineSince: null }).where(eq(camps.id, campId));
    forgetCachedCamp(campId);
    await writeAudit(user, {
      action: "CAMP_SERVER_FORCE_UNLOCKED",
      entityType: "CAMP",
      entityId: campId,
      previousState: { linkId: c.linkId },
      newState: { reason },
    });
    return { success: true as const };
  } catch (err) {
    return { success: false as const, error: toActionError(err, "Could not unlock the camp.") };
  }
}
