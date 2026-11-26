// src/lib/judgement.ts
// Per-client setting (Phase 3C, owner decision 26-11-2026): "hide fitness judgement & doctor
// remarks" on everything the CLIENT receives (A4 summary, client Excel, PVC card, and the
// client logins' screens). Doctors still record them; Vyora staff still see them.
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { camps, clients } from "@/db/schema";
import { isClientScoped } from "@/lib/policy";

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
  const row = (
    await db
      .select({ hide: clients.hideJudgementOnReports })
      .from(camps)
      .innerJoin(clients, eq(camps.clientId, clients.id))
      .where(eq(camps.id, campId))
      .limit(1)
  )[0];
  return Boolean(row?.hide);
}

/** For client logins of a client with the setting on: the review without judgement and remarks. */
export function redactJudgement<T extends Record<string, unknown> | null | undefined>(review: T, role: string, hide: boolean): T {
  if (!review || !hide || !isClientScoped(role)) return review;
  const copy: Record<string, unknown> = { ...review, judgementHidden: true };
  for (const f of JUDGEMENT_FIELDS) if (f in copy) copy[f] = null;
  return copy as T;
}
