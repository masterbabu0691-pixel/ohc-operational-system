// src/actions/sample-actions.ts
// Phlebotomy samples added by Super Admin (Desks & Samples settings). See lib/samples.ts.
"use server";

import { revalidatePath } from "next/cache";
import { db } from "@/db";
import { systemSettings } from "@/db/schema";
import { getCurrentUser, requireUser } from "@/lib/authz";
import { writeAudit } from "@/lib/audit";
import { ValidationError, toActionError } from "@/lib/action-errors";
import { loadSamplesConfig } from "@/lib/sample-store";
import { SAMPLES_CONFIG_KEY, normalizeSamplesConfig, type SamplesConfig } from "@/lib/samples";

export async function listSamples(): Promise<{ config: SamplesConfig; canEdit: boolean }> {
  try {
    const user = await getCurrentUser();
    if (!user) return { config: { samples: [], kitFormat: "NINE_DIGITS" as const }, canEdit: false };
    return { config: await loadSamplesConfig(), canEdit: user.role === "SUPER_ADMIN" || user.role === "ADMIN" };
  } catch {
    return { config: { samples: [], kitFormat: "NINE_DIGITS" as const }, canEdit: false };
  }
}

export async function saveSamples(input: unknown) {
  try {
    const actor = await requireUser(["SUPER_ADMIN", "ADMIN"]);
    const before = await loadSamplesConfig();
    const next = normalizeSamplesConfig(input);
    const rawCount = Array.isArray((input as SamplesConfig)?.samples) ? (input as SamplesConfig).samples.filter((s) => String(s?.name ?? "").trim()).length : 0;
    if (next.samples.length < rawCount) throw new ValidationError("Each sample needs its own name (Blood and Urine are built in).");
    // A sample that was removed but already has results stays, switched off (records stay linked).
    for (const old of before.samples) {
      if (!next.samples.some((s) => s.key === old.key)) next.samples.push({ ...old, active: false });
    }
    await db
      .insert(systemSettings)
      .values({ key: SAMPLES_CONFIG_KEY, value: next })
      .onConflictDoUpdate({ target: systemSettings.key, set: { value: next, updatedAt: new Date() } });
    await writeAudit(actor, {
      action: "SAMPLES_UPDATED",
      entityType: "SYSTEM_SETTING",
      entityId: SAMPLES_CONFIG_KEY,
      previousState: before as unknown as Record<string, unknown>,
      newState: next as unknown as Record<string, unknown>,
    });
    revalidatePath("/admin/desks");
    revalidatePath("/phlebotomy");
    return { success: true as const, config: next };
  } catch (err: unknown) {
    return { success: false as const, error: toActionError(err) };
  }
}
