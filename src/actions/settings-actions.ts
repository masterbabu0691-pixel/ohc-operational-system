// src/actions/settings-actions.ts
"use server";

import { revalidatePath } from "next/cache";
import { db } from "@/db";
import { systemSettings } from "@/db/schema";
import { requireUser } from "@/lib/authz";
import { writeAudit } from "@/lib/audit";
import { ADMIN_ROLES } from "@/lib/policy";
import { ValidationError, toActionError } from "@/lib/action-errors";
import { SITE_SETTINGS_KEY, cleanQrUrl, loadSiteSettings, type SiteSettings } from "@/lib/site-settings";

/** Card & report settings (admins can view; only Super Admin can change). */
export async function getSiteSettings(): Promise<{ settings: SiteSettings; canEdit: boolean }> {
  const user = await requireUser(ADMIN_ROLES);
  return { settings: await loadSiteSettings(), canEdit: user.role === "SUPER_ADMIN" };
}

export async function saveSiteSettings(input: Partial<SiteSettings>) {
  try {
    const user = await requireUser(["SUPER_ADMIN"]);
    const current = await loadSiteSettings();
    const next: SiteSettings = { ...current };
    for (const k of Object.keys(current) as (keyof SiteSettings)[]) {
      const v = input[k];
      if (typeof v !== "string") continue;
      const t = v.trim();
      if (!t) throw new ValidationError("Fields cannot be empty.");
      if (t.length > 300) throw new ValidationError("Text is too long.");
      next[k] = t;
    }
    try {
      next.qrUrl = cleanQrUrl(next.qrUrl);
    } catch {
      throw new ValidationError("Enter a valid website address for the QR code, e.g. www.vyorahealthcare.com");
    }
    await db
      .insert(systemSettings)
      .values({ key: SITE_SETTINGS_KEY, value: next, updatedAt: new Date() })
      .onConflictDoUpdate({ target: systemSettings.key, set: { value: next, updatedAt: new Date() } });
    await writeAudit(user, { action: "SITE_SETTINGS_UPDATED", entityType: "SYSTEM_SETTING", entityId: SITE_SETTINGS_KEY, previousState: current, newState: next });
    revalidatePath("/admin/settings");
    return { success: true, settings: next };
  } catch (err: unknown) {
    return { success: false, error: toActionError(err) };
  }
}
