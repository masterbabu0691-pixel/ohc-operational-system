// src/actions/template-actions.ts
"use server";

import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { db } from "@/db";
import { systemSettings } from "@/db/schema";
import { requireUser } from "@/lib/authz";
import { writeAudit } from "@/lib/audit";
import { TEMPLATE_EDIT_ROLES, hasRole } from "@/lib/policy";
import { ValidationError, toActionError } from "@/lib/action-errors";
import { TEMPLATE_DESKS, TEMPLATE_SETTING_KEY, mergeTemplates, type NormalTemplates, type TemplateDesk } from "@/lib/templates";

async function readTemplates(): Promise<NormalTemplates> {
  const row = (await db.select({ value: systemSettings.value }).from(systemSettings).where(eq(systemSettings.key, TEMPLATE_SETTING_KEY)).limit(1))[0];
  return mergeTemplates(row?.value);
}

/** Normal templates for the desks (any signed-in staff), and whether this user may edit them. */
export async function getNormalTemplates(): Promise<{ templates: NormalTemplates; canEdit: boolean }> {
  try {
    const user = await requireUser();
    return { templates: await readTemplates(), canEdit: hasRole(user.role, TEMPLATE_EDIT_ROLES) };
  } catch {
    return { templates: mergeTemplates(null), canEdit: false };
  }
}

/** Saves one desk's template wording (Super Admin / Office Doctor). Empty text = no template for that box. */
export async function saveNormalTemplates(params: { desk: TemplateDesk; values: Record<string, string> }) {
  try {
    const user = await requireUser(TEMPLATE_EDIT_ROLES);
    const def = TEMPLATE_DESKS.find((d) => d.desk === params.desk);
    if (!def) throw new ValidationError("Unknown desk.");
    const current = await readTemplates();
    const next: NormalTemplates = { ...current, [params.desk]: { ...current[params.desk] } };
    for (const f of def.fields) {
      const v = params.values?.[f.key];
      if (typeof v !== "string") continue;
      if (v.length > 500) throw new ValidationError(`${f.label}: template text is too long (max 500 characters).`);
      next[params.desk][f.key] = v.trim();
    }
    await db
      .insert(systemSettings)
      .values({ key: TEMPLATE_SETTING_KEY, value: next, updatedAt: new Date() })
      .onConflictDoUpdate({ target: systemSettings.key, set: { value: next, updatedAt: new Date() } });
    await writeAudit(user, {
      action: "NORMAL_TEMPLATE_UPDATED",
      entityType: "SYSTEM_SETTING",
      entityId: `${TEMPLATE_SETTING_KEY}:${params.desk}`,
      previousState: current[params.desk],
      newState: next[params.desk],
    });
    revalidatePath("/templates");
    return { success: true };
  } catch (err: unknown) {
    return { success: false, error: toActionError(err) };
  }
}
