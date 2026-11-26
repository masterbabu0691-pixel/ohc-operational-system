// src/lib/judgement.ts
// Per-client setting (Phase 3C, owner decision 26-11-2026): "hide fitness judgement & doctor
// remarks" on everything the CLIENT receives (A4 summary, client Excel, PVC card, and the
// client logins' screens). Doctors still record them; Vyora staff still see them.
import { isClientScoped } from "@/lib/policy";
import { clientReportOptions } from "@/lib/report-options";

const JUDGEMENT_FIELDS = [
  "fitnessStatus",
  "followUpDate",
  "clinicalNotes",
  "recommendations",
  "vitalsRemark",
  "labRemark",
  "xrayRemark",
  "pftRemark",
  "audioRemark",
  "fieldDoctorExamRemark",
] as const;

export async function campHidesJudgement(campId: string): Promise<boolean> {
  return Boolean((await clientReportOptions(campId))?.hideJudgement);
}

/** For client logins of a client with the setting on: the review without judgement and remarks. */
export function redactJudgement<T extends Record<string, unknown> | null | undefined>(review: T, role: string, hide: boolean): T {
  if (!review || !hide || !isClientScoped(role)) return review;
  const copy: Record<string, unknown> = { ...review, judgementHidden: true };
  for (const f of JUDGEMENT_FIELDS) if (f in copy) copy[f] = null;
  return copy as T;
}
