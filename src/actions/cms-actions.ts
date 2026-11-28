// src/actions/cms-actions.ts
// "Lists & Content" (Super Admin edits everything) + the change history of all settings.
"use server";

import { and, desc, eq, inArray } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { db } from "@/db";
import { auditLogs, systemSettings, users } from "@/db/schema";
import { getCurrentUser, requireUser } from "@/lib/authz";
import { writeAudit } from "@/lib/audit";
import { ValidationError, toActionError } from "@/lib/action-errors";
import { loadCms } from "@/lib/cms-store";
import { CMS_KEY, DEFAULT_CMS, cmsDiff, normalizeCms, type CmsContent } from "@/lib/cms";
import { DEFAULT_EXCEL_LAYOUT, EXCEL_LAYOUT_KEY, excelLayoutDiff, normalizeExcelLayout, type ExcelLayout } from "@/lib/excel-layout";
import { loadExcelLayout } from "@/lib/camp-excel";

/** Current content (any signed-in user: desks and reports use it). */
export async function getCms(): Promise<CmsContent> {
  try {
    const user = await getCurrentUser();
    if (!user) return DEFAULT_CMS;
    return await loadCms();
  } catch {
    return DEFAULT_CMS;
  }
}

export async function saveCms(input: unknown) {
  try {
    const actor = await requireUser(["SUPER_ADMIN"]);
    const before = await loadCms();
    const next = normalizeCms(input);
    const changes = cmsDiff(before, next);
    if (changes.length === 0) throw new ValidationError("Nothing changed.");
    await db
      .insert(systemSettings)
      .values({ key: CMS_KEY, value: next })
      .onConflictDoUpdate({ target: systemSettings.key, set: { value: next, updatedAt: new Date() } });
    await writeAudit(actor, {
      action: "CMS_CONTENT_UPDATED",
      entityType: "SYSTEM_SETTING",
      entityId: CMS_KEY,
      previousState: before as unknown as Record<string, unknown>,
      newState: { ...(next as unknown as Record<string, unknown>), changes },
    });
    revalidatePath("/admin/content");
    return { success: true as const, content: next, changes };
  } catch (err: unknown) {
    return { success: false as const, error: toActionError(err) };
  }
}

const HISTORY_GROUPS: Record<string, string[]> = {
  settings: ["SYSTEM_SETTING"],
  tests: ["SERVICE", "LAB_PARAMETER_ALIAS"],
  clients: ["CLIENT"],
  staff: ["USER"],
};

/** Change history (Super Admin): who changed which setting, when, before → after. */
export async function getSettingsHistory(params: { group?: string; limit?: number } = {}) {
  try {
    await requireUser(["SUPER_ADMIN"]);
    const types = HISTORY_GROUPS[params.group ?? "settings"] ?? HISTORY_GROUPS.settings;
    const rows = await db
      .select({
        id: auditLogs.id,
        action: auditLogs.action,
        entityType: auditLogs.entityType,
        entityId: auditLogs.entityId,
        previousState: auditLogs.previousState,
        newState: auditLogs.newState,
        timestamp: auditLogs.timestamp,
        userName: users.name,
        userRole: auditLogs.userRole,
      })
      .from(auditLogs)
      .leftJoin(users, eq(users.id, auditLogs.userId))
      .where(
        types.includes("USER")
          ? and(inArray(auditLogs.entityType, types), inArray(auditLogs.action, ["USER_CREATED", "USER_UPDATED", "ADMIN_MANUAL_ACCOUNT_UNLOCK", "SECURITY_LOCKOUT_TRIGGERED"]))
          : inArray(auditLogs.entityType, types)
      )
      .orderBy(desc(auditLogs.timestamp))
      .limit(Math.min(Math.max(params.limit ?? 100, 1), 300));
    // Never send password hashes or similar secrets to the screen.
    const scrub = (v: unknown): unknown => {
      if (!v || typeof v !== "object") return v;
      return Object.fromEntries(Object.entries(v as Record<string, unknown>).filter(([k]) => !/password|hash|token/i.test(k)));
    };
    return rows.map((r) => ({ ...r, previousState: scrub(r.previousState), newState: scrub(r.newState) }));
  } catch {
    return [];
  }
}

/** Client Excel layout (sheets on/off + names; Master columns on/off, names, order). */
export async function getExcelLayout(): Promise<ExcelLayout> {
  try {
    const user = await getCurrentUser();
    if (!user) return DEFAULT_EXCEL_LAYOUT;
    return await loadExcelLayout();
  } catch {
    return DEFAULT_EXCEL_LAYOUT;
  }
}

export async function saveExcelLayout(input: unknown) {
  try {
    const actor = await requireUser(["SUPER_ADMIN"]);
    const before = await loadExcelLayout();
    const next = normalizeExcelLayout(input);
    const changes = excelLayoutDiff(before, next);
    if (changes.length === 0) throw new ValidationError("Nothing changed.");
    await db
      .insert(systemSettings)
      .values({ key: EXCEL_LAYOUT_KEY, value: next })
      .onConflictDoUpdate({ target: systemSettings.key, set: { value: next, updatedAt: new Date() } });
    await writeAudit(actor, {
      action: "EXCEL_LAYOUT_UPDATED",
      entityType: "SYSTEM_SETTING",
      entityId: EXCEL_LAYOUT_KEY,
      previousState: before as unknown as Record<string, unknown>,
      newState: { ...(next as unknown as Record<string, unknown>), changes },
    });
    revalidatePath("/admin/content");
    return { success: true as const, layout: next, changes };
  } catch (err: unknown) {
    return { success: false as const, error: toActionError(err) };
  }
}
