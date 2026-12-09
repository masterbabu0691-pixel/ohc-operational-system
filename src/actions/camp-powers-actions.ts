"use server";
// Camp-day powers (owner 09-12-2026): Super Admin pre-approves per camp what the Camp Coordinator may do on camp day
// (extra tests, moving a test to its own desk); the coordinator uses them – also on a zero-internet camp laptop.
import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { db } from "@/db";
import { camps, services, visitTestChanges, type CampConfigSnapshot } from "@/db/schema";
import { assertCampAccess, assertCampWritable, requireUser } from "@/lib/authz";
import { writeAudit } from "@/lib/audit";
import { ValidationError, toActionError } from "@/lib/action-errors";
import { COORDINATOR_ROLES } from "@/lib/policy";
import { maySplit, powersOf } from "@/lib/camp-powers";
import { applyCampSplit } from "@/lib/camp-powers-apply";
import { and, desc, inArray } from "drizzle-orm";

async function campSnap(campId: string) {
  const c = (await db.select({ snap: camps.configSnapshot, offlineLinkId: camps.offlineLinkId, clientId: camps.clientId }).from(camps).where(eq(camps.id, campId)).limit(1))[0];
  if (!c) throw new ValidationError("Camp not found.");
  return c;
}

/** Powers of one camp + what the screen needs (camp tests, catalogue, the camp-day log). */
export async function getCampPowers(campId: string) {
  try {
    const user = await requireUser(COORDINATOR_ROLES);
    await assertCampAccess(user, campId);
    const c = await campSnap(campId);
    const snap = c.snap as CampConfigSnapshot | null;
    const p = powersOf(snap);
    const catalogue = await db.select({ id: services.id, name: services.name, station: services.station }).from(services).where(eq(services.isActive, true));
    const campIds = snap?.serviceIds ?? [];
    const log = await db
      .select({ at: visitTestChanges.createdAt, serviceId: visitTestChanges.serviceId, action: visitTestChanges.action, isExtra: visitTestChanges.isExtra, reason: visitTestChanges.reason, by: visitTestChanges.byName, source: visitTestChanges.source })
      .from(visitTestChanges)
      .where(and(eq(visitTestChanges.campId, campId), inArray(visitTestChanges.source, ["COORDINATOR", "SUPER_ADMIN"])))
      .orderBy(desc(visitTestChanges.createdAt))
      .limit(300);
    return {
      success: true as const,
      role: user.role,
      canEdit: user.role === "SUPER_ADMIN",
      extraTests: p.extraTests,
      splits: p.splits,
      active: p.active,
      campTests: catalogue.filter((s) => campIds.includes(s.id)).map((s) => ({ ...s, station: String(s.station) })),
      catalogue: catalogue.map((s) => ({ ...s, station: String(s.station) })),
      log: log.map((l) => ({ ...l, at: l.at?.toISOString?.() ?? String(l.at) })),
    };
  } catch (err) {
    return { success: false as const, error: toActionError(err, "Could not load the camp-day powers.") };
  }
}

/** Super Admin: the pre-approved list for this camp (before it goes to the camp laptop, or any time online). */
export async function setCampPowers(input: { campId: string; extraTests: string[]; splits: { from: string; to: string }[] }) {
  try {
    const user = await requireUser(["SUPER_ADMIN"]);
    await assertCampAccess(user, input.campId);
    const c = await campSnap(input.campId);
    if (c.offlineLinkId) throw new ValidationError("This camp is on a camp laptop now – set the powers before moving it there.");
    const snap = c.snap as CampConfigSnapshot | null;
    if (!snap) throw new ValidationError("This camp has no frozen test list.");
    const known = new Set((await db.select({ id: services.id }).from(services)).map((s) => s.id));
    const extraTests = Array.from(new Set((input.extraTests ?? []).filter((id) => known.has(id))));
    const splits = (input.splits ?? []).filter((s) => known.has(s.from) && known.has(s.to) && s.from !== s.to);
    const next: CampConfigSnapshot = { ...snap, campPowers: { ...(snap.campPowers ?? {}), extraTests, splits } };
    await db.update(camps).set({ configSnapshot: next }).where(eq(camps.id, input.campId));
    await writeAudit(user, { action: "CAMP_POWERS_SET", entityType: "CAMP", entityId: input.campId, previousState: { ...(snap.campPowers ?? {}) }, newState: { extraTests, splits } });
    revalidatePath("/coordinator");
    return { success: true as const };
  } catch (err) {
    return { success: false as const, error: toActionError(err, "Could not save the camp-day powers.") };
  }
}

/** Coordinator (pre-approved) / Super Admin: move a test to its own desk for this camp. */
export async function splitCampTest(input: { campId: string; from: string; to: string }) {
  try {
    const user = await requireUser(COORDINATOR_ROLES);
    const camp = await assertCampAccess(user, input.campId);
    await assertCampWritable(camp);
    const c = await campSnap(input.campId);
    if (!maySplit(user.role, c.snap as CampConfigSnapshot | null, input)) throw new ValidationError("This move is not pre-approved for this camp – ask Super Admin.");
    const r = await applyCampSplit({ id: user.id, name: user.name, role: user.role }, input.campId, { from: input.from, to: input.to });
    revalidatePath("/coordinator");
    revalidatePath("/reception");
    return { success: true as const, ...r };
  } catch (err) {
    return { success: false as const, error: toActionError(err, "Could not move the test to its own desk.") };
  }
}

// ---------------------------------------------------------------- thermal slip printing per camp (owner 09-12-2026)
/** The camp's slip printing switch and what the client has set. */
export async function getCampSlipMode(campId: string) {
  try {
    const user = await requireUser(COORDINATOR_ROLES);
    await assertCampAccess(user, campId);
    const c = (await db.select({ snap: camps.configSnapshot, clientId: camps.clientId }).from(camps).where(eq(camps.id, campId)).limit(1))[0];
    if (!c) throw new ValidationError("Camp not found.");
    const { clients } = await import("@/db/schema");
    const { normalizeSlipSettings } = await import("@/lib/checkin-slip");
    const cl = (await db.select({ s: clients.slipSettings }).from(clients).where(eq(clients.id, c.clientId)).limit(1))[0];
    return { success: true as const, mode: (c.snap as CampConfigSnapshot | null)?.slipMode ?? "client", clientEnabled: normalizeSlipSettings(cl?.s).enabled };
  } catch (err) {
    return { success: false as const, error: toActionError(err) };
  }
}

/** Camp Coordinator: thermal printer at this camp on / off / follow the client (also on the camp laptop). */
export async function setCampSlipMode(input: { campId: string; mode: "client" | "on" | "off" }) {
  try {
    const user = await requireUser(COORDINATOR_ROLES);
    await assertCampAccess(user, input.campId);
    if (!["client", "on", "off"].includes(input.mode)) throw new ValidationError("Choose on, off or client setting.");
    const c = await campSnap(input.campId);
    const snap = c.snap as CampConfigSnapshot | null;
    if (!snap) throw new ValidationError("This camp has no frozen test list.");
    await db.update(camps).set({ configSnapshot: { ...snap, slipMode: input.mode } }).where(eq(camps.id, input.campId));
    await writeAudit(user, { action: "CAMP_SLIP_PRINT_SET", entityType: "CAMP", entityId: input.campId, previousState: { slipMode: snap.slipMode ?? "client" }, newState: { slipMode: input.mode } });
    return { success: true as const };
  } catch (err) {
    return { success: false as const, error: toActionError(err, "Could not save the printer setting.") };
  }
}
