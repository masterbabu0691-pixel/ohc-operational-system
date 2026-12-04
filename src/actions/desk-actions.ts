// src/actions/desk-actions.ts
// Desks added by Super Admin from settings (owner decisions 27-11-2026). See lib/desks.ts.
"use server";

import { eq } from "drizzle-orm";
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
