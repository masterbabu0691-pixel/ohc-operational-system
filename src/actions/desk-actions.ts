// src/actions/desk-actions.ts
// Desks added by Super Admin from settings (owner decisions 27-11-2026). See lib/desks.ts.
"use server";

import { eq, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { db } from "@/db";
import { services, systemSettings } from "@/db/schema";
import { getCurrentUser, requireUser } from "@/lib/authz";
import { writeAudit } from "@/lib/audit";
import { ValidationError, toActionError } from "@/lib/action-errors";
import { loadDesksConfig } from "@/lib/desk-store";
import { DESKS_CONFIG_KEY, cleanDesk, deskProblems, type CustomDesk, type DesksConfig } from "@/lib/desks";
import { hasRole, stationWriteRoles, technicianStationAllowed } from "@/lib/policy";

/** Desk list for menus, desk pages and settings (no secrets; any signed-in user). */
export async function listDesks(): Promise<{ desks: CustomDesk[]; canEdit: boolean }> {
  try {
    const user = await getCurrentUser();
    if (!user) return { desks: [], canEdit: false };
    const { desks } = await loadDesksConfig();
    return { desks, canEdit: user.role === "SUPER_ADMIN" || user.role === "ADMIN" };
  } catch {
    return { desks: [], canEdit: false };
  }
}

/** The desks the signed-in user may work at (for the menu / landing). */
export async function myDesks(): Promise<{ code: string; name: string; parent: string | null }[]> {
  try {
    const user = await getCurrentUser();
    if (!user) return [];
    const { desks } = await loadDesksConfig();
    return desks
      .filter((d) => d.active && hasRole(user.role, stationWriteRoles(d.code, d)) && technicianStationAllowed(user, d.code))
      .map((d) => ({ code: d.code, name: d.name, parent: d.parent }));
  } catch {
    return [];
  }
}

async function storeConfig(next: DesksConfig) {
  await db
    .insert(systemSettings)
    .values({ key: DESKS_CONFIG_KEY, value: next })
    .onConflictDoUpdate({ target: systemSettings.key, set: { value: next, updatedAt: new Date() } });
}

/** The desk's matching test, so it can be ticked in client packages. */
async function upsertDeskService(desk: CustomDesk) {
  const values = {
    code: desk.serviceCode,
    name: desk.name,
    mainCategory: "CUSTOM_DESKS",
    subCategory: desk.name,
    station: desk.code,
    schemaDefinition: { fields: desk.fields.map((f) => f.label), desk: desk.code },
    isActive: desk.active,
  };
  const existing = await db.select({ id: services.id }).from(services).where(eq(services.code, desk.serviceCode)).limit(1);
  if (existing[0]) {
    await db.update(services).set(values).where(eq(services.id, existing[0].id));
  } else {
    await db.insert(services).values({ id: `srv_${desk.code.toLowerCase()}`, ...values });
  }
}

/** Create or update a desk (Super Admin). Returns the saved desk. */
export async function saveDesk(input: unknown) {
  try {
    const actor = await requireUser(["SUPER_ADMIN", "ADMIN"]);
    const config = await loadDesksConfig();
    const rawCode = (input as { code?: unknown })?.code;
    const current = config.desks.find((d) => d.code === rawCode);
    const others = config.desks.filter((d) => d !== current).map((d) => d.code);
    const desk = cleanDesk(current ? { ...(input as object), code: current.code } : { ...(input as object), code: undefined }, others);
    // Changing who works at a desk later is allowed; the code and its test never change.
    const problems = deskProblems(desk);
    if (problems.length) throw new ValidationError(problems.join(" "));
    if (config.desks.some((d) => d !== current && d.name.toLowerCase() === desk.name.toLowerCase())) {
      throw new ValidationError("A desk with this name already exists.");
    }
    const next: DesksConfig = {
      desks: current ? config.desks.map((d) => (d === current ? desk : d)) : [...config.desks, desk],
    };
    await storeConfig(next);
    await upsertDeskService(desk);
    // owner 09-12-2026: "takes over" applies to running camps at once (PFT stops asking PFR, reception gives the desk)
    const { sweepAllCampsTakeovers } = await import("@/lib/desk-takeover");
    await sweepAllCampsTakeovers({ id: actor.id, name: actor.name, role: actor.role });
    await writeAudit(actor, {
      action: current ? "DESK_UPDATED" : "DESK_CREATED",
      entityType: "SYSTEM_SETTING",
      entityId: desk.code,
      previousState: current ? (current as unknown as Record<string, unknown>) : undefined,
      newState: desk as unknown as Record<string, unknown>,
    });
    revalidatePath("/admin/desks");
    revalidatePath("/desk");
    return { success: true as const, desk };
  } catch (err: unknown) {
    return { success: false as const, error: toActionError(err) };
  }
}

/** Switch a desk off (kept for old records) or on again (Super Admin). */
export async function setDeskActive(params: { code: string; active: boolean }) {
  try {
    const actor = await requireUser(["SUPER_ADMIN", "ADMIN"]);
    const config = await loadDesksConfig();
    const desk = config.desks.find((d) => d.code === params.code);
    if (!desk) throw new ValidationError("Desk not found.");
    const updated = { ...desk, active: Boolean(params.active) };
    await storeConfig({ desks: config.desks.map((d) => (d === desk ? updated : d)) });
    await upsertDeskService(updated);
    if (updated.active) {
      const { sweepAllCampsTakeovers } = await import("@/lib/desk-takeover");
      await sweepAllCampsTakeovers({ id: actor.id, name: actor.name, role: actor.role });
    }
    await writeAudit(actor, {
      action: updated.active ? "DESK_SWITCHED_ON" : "DESK_SWITCHED_OFF",
      entityType: "SYSTEM_SETTING",
      entityId: desk.code,
      previousState: { active: desk.active },
      newState: { active: updated.active },
    });
    revalidatePath("/admin/desks");
    revalidatePath("/desk");
    return { success: true as const };
  } catch (err: unknown) {
    return { success: false as const, error: toActionError(err) };
  }
}

// ---------------------------------------------------------------- upload no longer mandatory (owner 07-12-2026)
// Results saved with "attach later" while the upload was mandatory stay "report pending". When Super Admin makes
// the upload optional, they may apply it to the people already done: those results become complete (no upload).
// Camps on a camp laptop are left alone (the laptop owns their desk records until the camp is finished there).

/** How many results of this desk still wait for an upload (per camp). */
export async function countPendingDeskUploads(code: string) {
  try {
    await requireUser(["SUPER_ADMIN", "ADMIN"]);
    const rows = (await db.execute(sql`select c.id "campId", c.name, count(*)::int n
        from diagnostic_records r join camps c on c.id = r.camp_id
        where r.station = ${code} and r.report_status = 'REPORT_PENDING' and c.offline_link_id is null
        group by 1, 2 order by 3 desc`)) as unknown as { rows?: { campId: string; name: string; n: number }[] };
    const list = rows.rows ?? (rows as unknown as { campId: string; name: string; n: number }[]);
    return { success: true as const, total: list.reduce((a, r) => a + r.n, 0), camps: list };
  } catch (err: unknown) {
    return { success: false as const, error: toActionError(err), total: 0, camps: [] };
  }
}

/** Marks those results complete without an upload. Only when the desk's upload is no longer mandatory. */
export async function completePendingDeskUploads(code: string) {
  try {
    const actor = await requireUser(["SUPER_ADMIN", "ADMIN"]);
    const desk = (await loadDesksConfig()).desks.find((d) => d.code === code);
    if (!desk) throw new ValidationError("Desk not found.");
    if (desk.reportRequired) throw new ValidationError("The upload is still mandatory for this desk – make it optional first.");
    const done = (await db.execute(sql`update diagnostic_records r set report_status = 'COMPLETE'
        from camps c where c.id = r.camp_id and r.station = ${code} and r.report_status = 'REPORT_PENDING' and c.offline_link_id is null
        returning r.id, r.camp_id`)) as unknown as { rows?: { id: string; camp_id: string }[] };
    const list = done.rows ?? (done as unknown as { id: string; camp_id: string }[]);
    const perCamp: Record<string, number> = {};
    for (const r of list) perCamp[r.camp_id] = (perCamp[r.camp_id] ?? 0) + 1;
    await writeAudit(actor, {
      action: "DESK_PENDING_UPLOADS_COMPLETED",
      entityType: "SYSTEM_SETTING",
      entityId: code,
      newState: { desk: desk.name, count: list.length, perCamp, recordIds: list.map((r) => r.id).slice(0, 5000) },
    });
    revalidatePath("/admin/desks");
    revalidatePath("/desk");
    revalidatePath("/doctor/office");
    return { success: true as const, count: list.length };
  } catch (err: unknown) {
    return { success: false as const, error: toActionError(err) };
  }
}
