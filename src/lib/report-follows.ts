// src/lib/report-follows.ts
// "Reports as attached" (owner 18-12-2026, Atladra X-ray): the Super Admin may allow, per camp and test, that the
// Office Doctor signs while the outside vendor's report is still pending. The summary then says "Reports as
// attached" (also after the report arrives – the signed summary text does not change), the report is attached
// later through the normal desk / bulk upload, and a report attached after sign-off that does not look normal is
// flagged for the doctor to review. Stored in system_settings (no schema change).
import "server-only";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { systemSettings } from "@/db/schema";

export const REPORT_FOLLOWS_KEY = "signoff.report_follows.v1";
export const REPORT_FOLLOWS_TEXT = "Reports as attached";
/** Tests whose report comes from an outside vendor and may follow after sign-off. */
export const REPORT_FOLLOWS_STATIONS = ["CHEST_XRAY", "SPIROMETRY_PFT", "AUDIOMETRY", "ECG"] as const;

export type ReportFollowsConfig = { camps: Record<string, string[]> };

let memo: { at: number; cfg: ReportFollowsConfig } | null = null;

export function normalizeReportFollows(v: unknown): ReportFollowsConfig {
  const camps: Record<string, string[]> = {};
  const raw = (v as { camps?: Record<string, unknown> } | null)?.camps ?? {};
  for (const [campId, list] of Object.entries(raw)) {
    const ok = (Array.isArray(list) ? list : []).map(String).filter((s) => (REPORT_FOLLOWS_STATIONS as readonly string[]).includes(s));
    if (ok.length) camps[campId] = Array.from(new Set(ok));
  }
  return { camps };
}

export async function loadReportFollows(fresh = false): Promise<ReportFollowsConfig> {
  if (!fresh && memo && Date.now() - memo.at < 15_000) return memo.cfg;
  const row = (await db.select({ value: systemSettings.value }).from(systemSettings).where(eq(systemSettings.key, REPORT_FOLLOWS_KEY)).limit(1))[0];
  const cfg = normalizeReportFollows(row?.value);
  memo = { at: Date.now(), cfg };
  return cfg;
}

export function clearReportFollowsMemo() {
  memo = null;
}

/** Stations of this camp whose report may follow after the sign-off. */
export async function reportFollowsStations(campId: string): Promise<Set<string>> {
  return new Set((await loadReportFollows()).camps[campId] ?? []);
}

/** Report text that does not look normal → the doctor reviews it (used for reports attached after sign-off). */
export function looksAbnormal(text: string | null | undefined): boolean {
  const t = String(text ?? "").toLowerCase();
  if (!t.trim()) return false;
  if (/\b(opacit|cardiomegal|effusion|consolidat|fibros|nodul|lesion|mass\b|infiltrat|blunt|prominen|calcif|koch|tuberc|pneumon|collapse|enlarg|obstruct|restrict|hearing loss|sinus tach|brady|ischemi|block\b|abnormal)/.test(t.replace(/no (significant )?abnormalit\w*|no abnormal\w*|not abnormal/g, ""))) return true;
  return false;
}
