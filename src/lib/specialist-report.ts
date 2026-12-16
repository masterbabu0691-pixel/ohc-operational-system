// src/lib/specialist-report.ts — builds the report page a specialist signs (owner 16-12-2026: the SAME page is shown
// as an unsigned preview first, so the doctor sees exactly what they sign). Vision by the nurse (manual) and added
// desks with values (e.g. computerized vision) get a generated page; other tests stamp the attached report file.
import "server-only";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { employees } from "@/db/schema";
import { ValidationError, cleanText } from "@/lib/action-errors";
import { indiaDate, printDate } from "@/lib/validity";
import { loadDesk } from "@/lib/desk-store";
import { deskReportPdf, deskReportRows, latestResultFiles, readStoredFile, stampReport, visionReportPdf, type SignBlock } from "@/lib/specialist-signoff";

/** Report title for an added desk ("Vision Screening_ Computerized" → ophthalmic vision report). */
export function deskReportTitle(name: string) {
  return /vision|eye|ophthal/i.test(name) ? "VISION SCREENING REPORT (OPHTHALMIC)" : `${name.replace(/_/g, " ").trim().toUpperCase()} REPORT`;
}

const DIST_ABN = /^(6\/(1[2-9]|[2-9]\d)|less)/i; // 6/12 or worse
const NEAR_ABN = /^(N(1[0-9]|[2-9]\d)|less)/i; // N10 or worse

/** Nurse (manual) vision values as rows; abnormal: distance 6/12 or worse, near N10 or worse, colour not normal. */
export function nurseVisionRows(e: { nurseVisionDistanceRight: string | null; nurseVisionDistanceLeft: string | null; nurseVisionNearRight: string | null; nurseVisionNearLeft: string | null; nurseColorVision: string | null }) {
  const v = (x: string | null) => (x ?? "").trim();
  return [
    { label: "Distance vision – Right", value: v(e.nurseVisionDistanceRight), abnormal: DIST_ABN.test(v(e.nurseVisionDistanceRight)) },
    { label: "Distance vision – Left", value: v(e.nurseVisionDistanceLeft), abnormal: DIST_ABN.test(v(e.nurseVisionDistanceLeft)) },
    { label: "Near vision – Right", value: v(e.nurseVisionNearRight), abnormal: NEAR_ABN.test(v(e.nurseVisionNearRight)) },
    { label: "Near vision – Left", value: v(e.nurseVisionNearLeft), abnormal: NEAR_ABN.test(v(e.nurseVisionNearLeft)) },
    { label: "Colour vision", value: v(e.nurseColorVision), abnormal: Boolean(v(e.nurseColorVision)) && !/^normal/i.test(v(e.nurseColorVision)) },
  ];
}
export const hasNurseVision = (rows: { value: string }[]) => rows.some((r) => r.value !== "");

/** The page to sign (or preview). Returns the PDF and the source report file (if a file was stamped). */
export async function buildSpecialistReport(p: { employeeId: string; campId: string; station: string; fileId?: string; remark?: string }, block: SignBlock, position: Parameters<typeof stampReport>[2]): Promise<{ pdf: Buffer; sourceFileId: string | null }> {
  const emp = (await db.select().from(employees).where(and(eq(employees.id, p.employeeId), eq(employees.campId, p.campId))).limit(1))[0];
  if (!emp) throw new ValidationError("Employee not found in this camp.");
  const remark = cleanText(p.remark) ?? "";
  if (p.station === "VISION_SCREENING") {
    const rows = nurseVisionRows(emp);
    if (!hasNurseVision(rows)) throw new ValidationError("No vision values recorded by the nurse for this person yet.");
    const pdf = await visionReportPdf(
      {
        name: emp.fullName, uhid: emp.uhid, empCode: emp.empCode, date: printDate(indiaDate(emp.checkedInAt ?? new Date())),
        rows: [...rows.map((r) => [r.label, r.value] as [string, string]), ...(remark ? ([["Specialist remark", remark]] as [string, string][]) : [])],
      },
      block, position,
    );
    return { pdf, sourceFileId: null };
  }
  const desk = p.station.startsWith("DESK_") ? await loadDesk(p.station) : undefined;
  if (desk && desk.fields.some((f) => f.type !== "upload")) {
    const r = await latestResultFiles(p.employeeId, p.campId, p.station);
    if (!r.record) throw new ValidationError("The test result is not saved yet.");
    const attachments = [];
    for (const f of r.files) if (f.mimeType) attachments.push({ bytes: await readStoredFile(f.storageKey), mime: f.mimeType });
    const pdf = await deskReportPdf(
      {
        title: deskReportTitle(desk.name), name: emp.fullName, uhid: emp.uhid, empCode: emp.empCode,
        ageSex: [emp.age ? `${emp.age} y` : "", emp.gender ? String(emp.gender).charAt(0) : ""].filter(Boolean).join(" / "),
        date: printDate(indiaDate(r.record.createdAt ?? emp.checkedInAt ?? new Date())),
        rows: deskReportRows(desk.fields, (r.record.structuredData ?? {}) as Record<string, unknown>),
        findings: r.record.findingsSummary ?? "", remark,
      },
      attachments, block, position,
    );
    return { pdf, sourceFileId: null };
  }
  const r = await latestResultFiles(p.employeeId, p.campId, p.station);
  if (!r.record) throw new ValidationError("The test result is not saved yet.");
  if (r.record.reportStatus === "REPORT_PENDING") throw new ValidationError("The report file is not attached yet.");
  const src = p.fileId ? r.files.find((f) => f.id === p.fileId) : r.files[0];
  if (!src) throw new ValidationError("No report file to sign. Ask the desk to attach the report.");
  return { pdf: await stampReport({ bytes: await readStoredFile(src.storageKey), mime: src.mimeType }, block, position), sourceFileId: src.id };
}
