// src/lib/report-options.ts
// What a client's summary / health card may show (client onboarding settings) and the certificate
// dates. Signed reports use the dates fixed at sign-off; before signing they are a preview.
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { camps, clients, employees, fieldDoctorExams } from "@/db/schema";
import { indiaDate, validTill } from "@/lib/validity";

export interface ClientReportOptions {
  clientName: string;
  hideClientName: boolean;
  hideAgencyName: boolean;
  hideJudgement: boolean;
  defaultValidityMonths: number;
}

export async function clientReportOptions(campId: string): Promise<ClientReportOptions | null> {
  const row = (
    await db
      .select({
        clientName: clients.name,
        hideClientName: clients.hideClientNameOnReports,
        hideAgencyName: clients.hideAgencyNameOnReports,
        hideJudgement: clients.hideJudgementOnReports,
        defaultValidityMonths: clients.defaultValidityMonths,
      })
      .from(camps)
      .innerJoin(clients, eq(camps.clientId, clients.id))
      .where(eq(camps.id, campId))
      .limit(1)
  )[0];
  return row ?? null;
}

export interface CertificateDates {
  examinationDate: string;
  validityMonths: number;
  validTill: string;
  /** True until the Office Doctor signs (dates may still change, e.g. validity edited). */
  provisional: boolean;
}

export async function certificateDates(
  employeeId: string,
  signed: { examinationDate: string | null; validityMonths: number | null; validTill: string | null; isSigned: boolean } | null,
  defaultMonths: number
): Promise<CertificateDates> {
  if (signed?.isSigned && signed.examinationDate && signed.validityMonths && signed.validTill) {
    return { examinationDate: signed.examinationDate, validityMonths: signed.validityMonths, validTill: signed.validTill, provisional: false };
  }
  const e = (
    await db
      .select({ checkedInAt: employees.checkedInAt, own: employees.validityMonths, examinedAt: fieldDoctorExams.examinedAt })
      .from(employees)
      .leftJoin(fieldDoctorExams, eq(fieldDoctorExams.employeeId, employees.id))
      .where(eq(employees.id, employeeId))
      .limit(1)
  )[0];
  const examinationDate = indiaDate(e?.checkedInAt ?? e?.examinedAt ?? new Date());
  const months = e?.own ?? defaultMonths;
  return { examinationDate, validityMonths: months, validTill: validTill(examinationDate, months), provisional: true };
}
