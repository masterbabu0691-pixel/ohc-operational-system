// src/lib/camp-config.ts
// Every camp works from its own frozen copy of the package (taken at camp creation), so
// editing a client's package never changes camps that already exist.
import { eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { camps, clientPackages, services, type CampConfigSnapshot } from "@/db/schema";

export type SnapshotService = CampConfigSnapshot["services"][number];

/** Camps archived as demo/test data are hidden from every desk and report (never deleted). */
export const ARCHIVED_CAMP_STATUS = "ARCHIVED_DEMO";
/** Camps in the recycle bin (0024): hidden everywhere, restorable for 30 days, then erased. */
export const DELETED_CAMP_STATUS = "DELETED";
/** Statuses never shown on desks, lists, history or reports. */
export const HIDDEN_CAMP_STATUSES = [ARCHIVED_CAMP_STATUS, DELETED_CAMP_STATUS];
export const RECYCLE_BIN_DAYS = 30;

export async function buildCampSnapshot(packageId: string, source: string): Promise<CampConfigSnapshot> {
  const pkg = (await db.select().from(clientPackages).where(eq(clientPackages.id, packageId)).limit(1))[0];
  if (!pkg) throw new Error("Package not found.");
  const ids = Array.isArray(pkg.activeServiceIds) ? pkg.activeServiceIds : [];
  const rows = ids.length ? await db.select().from(services).where(inArray(services.id, ids)) : [];
  // owner 09-12-2026: a desk that "takes over" a test (e.g. PFR desk ← Peak Flow) replaces it in new snapshots
  const { snapshotWithTakeovers } = await import("@/lib/desk-takeover");
  return snapshotWithTakeovers({
    packageId: pkg.id,
    packageName: pkg.name,
    serviceIds: ids,
    // 0026: tests only for selected employees
    optionalServiceIds: (Array.isArray(pkg.optionalServiceIds) ? pkg.optionalServiceIds : []).filter((id) => ids.includes(id)),
    services: rows.map((s) => ({
      id: s.id,
      code: s.code,
      name: s.name,
      mainCategory: s.mainCategory,
      subCategory: s.subCategory,
      station: s.station,
      schemaDefinition: s.schemaDefinition,
      isActive: s.isActive,
    })),
    snapshotAt: new Date().toISOString(),
    source,
  });
}

/**
 * The services contracted for a camp. Uses the camp's snapshot; camps created before
 * Phase 2 that were never snapshotted fall back to the live package.
 */
export async function getCampServiceConfig(campId: string): Promise<{
  packageId: string | null;
  serviceIds: string[];
  /** 0026: tests only for selected employees (the others are for everyone). */
  optionalServiceIds: string[];
  services: SnapshotService[];
  fromSnapshot: boolean;
}> {
  const camp = (
    await db
      .select({ packageId: camps.packageId, snapshot: camps.configSnapshot })
      .from(camps)
      .where(eq(camps.id, campId))
      .limit(1)
  )[0];
  if (!camp) return { packageId: null, serviceIds: [], optionalServiceIds: [], services: [], fromSnapshot: false };
  if (camp.snapshot && Array.isArray(camp.snapshot.serviceIds)) {
    return {
      packageId: camp.snapshot.packageId,
      serviceIds: camp.snapshot.serviceIds,
      optionalServiceIds: camp.snapshot.optionalServiceIds ?? [],
      services: camp.snapshot.services ?? [],
      fromSnapshot: true,
    };
  }
  const live = await buildCampSnapshot(camp.packageId, "live-fallback");
  return { packageId: live.packageId, serviceIds: live.serviceIds, optionalServiceIds: live.optionalServiceIds ?? [], services: live.services, fromSnapshot: false };
}

/**
 * Service definitions for a list of ids: snapshot first, then the live catalogue for
 * person-specific extras added at the camp (e.g. a special tube).
 */
export async function resolveServices(campId: string, ids: string[]): Promise<SnapshotService[]> {
  const cfg = await getCampServiceConfig(campId);
  const byId = new Map(cfg.services.map((s) => [s.id, s]));
  const missing = ids.filter((id) => !byId.has(id));
  if (missing.length) {
    const live = await db.select().from(services).where(inArray(services.id, missing));
    for (const s of live) {
      byId.set(s.id, {
        id: s.id,
        code: s.code,
        name: s.name,
        mainCategory: s.mainCategory,
        subCategory: s.subCategory,
        station: s.station,
        schemaDefinition: s.schemaDefinition,
        isActive: s.isActive,
      });
    }
  }
  return ids.map((id) => byId.get(id)).filter((s): s is SnapshotService => Boolean(s));
}
