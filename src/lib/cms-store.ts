// src/lib/cms-store.ts
// Server-side: load the "Lists & Content" settings (with the older list keys as fallback).
import { inArray } from "drizzle-orm";
import { db } from "@/db";
import { systemSettings } from "@/db/schema";
import { LIST_SETTING_KEYS } from "@/lib/clinical-lists";
import { CMS_KEY, normalizeCms, type CmsContent } from "@/lib/cms";

export async function loadCms(): Promise<CmsContent> {
  const rows = await db
    .select({ key: systemSettings.key, value: systemSettings.value })
    .from(systemSettings)
    .where(inArray(systemSettings.key, [CMS_KEY, LIST_SETTING_KEYS.pastHistory, LIST_SETTING_KEYS.comorbidities]));
  const get = (k: string) => rows.find((r) => r.key === k)?.value;
  return normalizeCms(get(CMS_KEY), { pastHistory: get(LIST_SETTING_KEYS.pastHistory), comorbidities: get(LIST_SETTING_KEYS.comorbidities) });
}
