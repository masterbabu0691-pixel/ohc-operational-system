// src/actions/signoff-bulk-actions.ts
// One-click final sign-off of NORMAL employees (owner 16-12-2026). Everyone else stays manual verify.
// Signing goes through the SAME action as a manual sign-off (submitOfficeDoctorReview), so every rule still
// applies: the doctor's own approved signature, registration number, specialists signed, reports attached,
// serial number. Fitness FIT, remarks empty (owner's choice). The check is repeated on the server right before
// each signature – the list on screen is never trusted.
"use server";

import { inArray } from "drizzle-orm";
import { db } from "@/db";
import { employees, systemSettings } from "@/db/schema";
import { assertCampAccess, requireUser } from "@/lib/authz";
import { writeAudit } from "@/lib/audit";
import { ValidationError, toActionError } from "@/lib/action-errors";
import { OVERSIGHT_READ_ROLES, SIGNING_DOCTOR_ROLES } from "@/lib/policy";
import { buildSummaries, type SummaryData } from "@/lib/summary-report";
import { SIGNOFF_CONFIG_KEY, STANDARD_FLAGS, normalizeSignoffConfig, type SignoffConfig } from "@/lib/signoff-check";
import { campSignoffWaiting, checkEmployees, loadSignoffConfig } from "@/lib/signoff-readiness";
import { submitOfficeDoctorReview } from "@/actions/clinical-actions";

const VIEW_ROLES = [...SIGNING_DOCTOR_ROLES, ...OVERSIGHT_READ_ROLES, "SUPER_ADMIN", "ADMIN"] as const;
const MAX_PER_CALL = 15;

const loadConfig = loadSignoffConfig;
const checkAll = (campId: string, summaries: SummaryData[], config: SignoffConfig) => checkEmployees(campId, summaries, config);

/** Final sign-off queue (owner 17-12-2026): unsigned people who cannot be signed yet, with what is missing. */
export async function getSignOffWaiting(campId: string) {
  try {
    const user = await requireUser([...VIEW_ROLES]);
    await assertCampAccess(user, campId);
    return { success: true as const, ...(await campSignoffWaiting(campId)) };
  } catch (err) {
    return { success: false as const, error: toActionError(err), waiting: {} as Record<string, string[]>, blanks: {} as Record<string, string[]> };
  }
}

/** Overview for the camp: one row per checked-in employee with its one-click state and reasons. */
export async function getOneClickOverview(campId: string) {
  try {
    const user = await requireUser([...VIEW_ROLES]);
    await assertCampAccess(user, campId);
    const config = await loadConfig();
    const summaries = await buildSummaries(campId, {});
    const checks = await checkAll(campId, summaries, config);
    const meta = new Map(
      (summaries.length
        ? await db.select({ id: employees.id, uhid: employees.uhid, empCode: employees.empCode, name: employees.fullName }).from(employees).where(inArray(employees.id, summaries.map((s) => s.employeeId)))
        : []
      ).map((m) => [m.id, m]),
    );
    const rows = summaries.map((s) => {
      const m = meta.get(s.employeeId);
      const c = checks.get(s.employeeId)!;
      return { employeeId: s.employeeId, uhid: m?.uhid ?? s.uhid, empCode: m?.empCode ?? "", name: m?.name ?? "", agency: s.agencyName ?? "", ...c };
    });
    const flagsSeen = Array.from(new Set(rows.flatMap((r) => r.flags))).sort();
    return { success: true as const, rows, minorFlags: config.minorFlags, suggestions: Array.from(new Set([...STANDARD_FLAGS, ...flagsSeen])), canEditFlags: user.role === "SUPER_ADMIN", canSign: SIGNING_DOCTOR_ROLES.includes(user.role as never) };
  } catch (err) {
    return { success: false as const, error: toActionError(err), rows: [], minorFlags: [], suggestions: [], canEditFlags: false, canSign: false };
  }
}

/**
 * Signs up to 15 employees FIT in one call (the screen sends batches and shows progress).
 * Each one is checked again here; anyone not "ready" now is skipped with the reason.
 */
export async function signNormalReports(campId: string, employeeIds: string[]) {
  try {
    const user = await requireUser([...SIGNING_DOCTOR_ROLES]);
    await assertCampAccess(user, campId);
    const ids = Array.from(new Set(employeeIds)).slice(0, MAX_PER_CALL);
    if (!ids.length) throw new ValidationError("Nobody selected.");
    const config = await loadConfig();
    const summaries = await buildSummaries(campId, { employeeIds: ids });
    const checks = await checkAll(campId, summaries, config);
    const results: { employeeId: string; ok: boolean; error?: string }[] = [];
    for (const id of ids) {
      const c = checks.get(id);
      if (!c) {
        results.push({ employeeId: id, ok: false, error: "Not in this camp." });
        continue;
      }
      if (c.state !== "ready") {
        const why = c.state === "signed" ? "already signed" : c.state === "manual" ? `needs manual check: ${c.majorFlags.join(", ")}` : `not ready: ${c.waiting.join(", ")}`;
        results.push({ employeeId: id, ok: false, error: why });
        continue;
      }
      const r = await submitOfficeDoctorReview({ employeeId: id, campId, fitnessStatus: "FIT" });
      results.push({ employeeId: id, ok: Boolean(r?.success), error: r?.success ? undefined : (r as { error?: string })?.error || "Not signed." });
      // the doctor's signature itself is missing / not approved → no point trying the rest
      if (!r?.success && /signature/i.test(String((r as { error?: string })?.error))) break;
    }
    const signed = results.filter((r) => r.ok).map((r) => r.employeeId);
    if (signed.length) {
      await writeAudit(user, {
        action: "FITNESS_REVIEW_ONE_CLICK",
        entityType: "CAMP",
        entityId: campId,
        newState: { signed, fitness: "FIT", remarks: "empty", minorFlags: config.minorFlags, minorFlagsUsed: Object.fromEntries(signed.map((id) => [id, checks.get(id)?.flags ?? []])) },
      });
    }
    return { success: true as const, results };
  } catch (err) {
    return { success: false as const, error: toActionError(err), results: [] as { employeeId: string; ok: boolean; error?: string }[] };
  }
}

/** Super Admin: the minor flags that still allow a one-click FIT (add / change / remove). */
export async function saveMinorFlags(minorFlags: string[]) {
  try {
    const user = await requireUser(["SUPER_ADMIN"]);
    const before = await loadConfig();
    const next = normalizeSignoffConfig({ minorFlags });
    await db
      .insert(systemSettings)
      .values({ key: SIGNOFF_CONFIG_KEY, value: next, updatedAt: new Date() })
      .onConflictDoUpdate({ target: systemSettings.key, set: { value: next, updatedAt: new Date() } });
    await writeAudit(user, { action: "SIGNOFF_MINOR_FLAGS_UPDATED", entityType: "SYSTEM_SETTING", entityId: SIGNOFF_CONFIG_KEY, previousState: before, newState: next });
    return { success: true as const, minorFlags: next.minorFlags };
  } catch (err) {
    return { success: false as const, error: toActionError(err), minorFlags: [] as string[] };
  }
}
