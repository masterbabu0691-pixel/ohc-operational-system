// src/lib/specialist-signoff.ts
// Specialist sign-off (owner decisions 27-11-2026):
//  - which tests of a visit need a specialist (client default + camp override, only tests in the
//    patient's package or actually done) and whether they are signed;
//  - stamping the specialist's signature block (approved signature + name, degree, reg no,
//    specialty, company, date, and Vyora's stamp per Super Admin setting) onto a COPY of the
//    report file. The original upload is never changed.
import { and, desc, eq } from "drizzle-orm";
import { readablePdfBytes } from "@/lib/pdf-decrypt";
import { PDFDocument, StandardFonts, rgb, type PDFImage, type PDFPage } from "pdf-lib";
import { db } from "@/db";
import { camps, clients, diagnosticRecords, employees, files, services, specialistSignoffs } from "@/db/schema";
import { getCampServiceConfig } from "@/lib/camp-config";
import { getStorage } from "@/lib/storage";
import { loadSpecialistConfig, stationLabel, type SignPosition } from "@/lib/specialist-config";
import { ValidationError } from "@/lib/action-errors";
import { inArray } from "drizzle-orm";
import { users } from "@/db/schema";

import { visitTests } from "@/lib/visit-tests";
export interface RequiredSignoff {
  station: string;
  specialistId: string;
  specialty: string;
  signed: boolean;
  signedFileId: string | null;
}

/** Specialist per test for a camp: client default overridden by the camp. */
export async function campSpecialistAssignments(campId: string): Promise<Record<string, string>> {
  const r = (
    await db
      .select({ client: clients.specialistDefaults, camp: camps.specialistAssignments })
      .from(camps)
      .innerJoin(clients, eq(camps.clientId, clients.id))
      .where(eq(camps.id, campId))
      .limit(1)
  )[0];
  const merged: Record<string, string> = { ...(r?.client ?? {}) };
  for (const [k, v] of Object.entries(r?.camp ?? {})) {
    if (v === "") delete merged[k]; // camp turned it off
    else if (v) merged[k] = v;
  }
  return merged;
}

/** The specialist sign-offs this visit needs, and which are done. */
export async function requiredSignoffs(employeeId: string, campId: string): Promise<RequiredSignoff[]> {
  const [assign, config, emp, campConfig, live, done, records] = await Promise.all([
    campSpecialistAssignments(campId),
    loadSpecialistConfig(),
    db.select({
      assigned: employees.assignedServiceIds,
      v1: employees.nurseVisionDistanceRight, v2: employees.nurseVisionDistanceLeft, v3: employees.nurseVisionNearRight, v4: employees.nurseVisionNearLeft, v5: employees.nurseColorVision,
    }).from(employees).where(eq(employees.id, employeeId)).limit(1),
    getCampServiceConfig(campId),
    db.select({ id: services.id, station: services.station }).from(services),
    db.select().from(specialistSignoffs).where(and(eq(specialistSignoffs.employeeId, employeeId), eq(specialistSignoffs.campId, campId))),
    db.select({ station: diagnosticRecords.station }).from(diagnosticRecords).where(and(eq(diagnosticRecords.employeeId, employeeId), eq(diagnosticRecords.campId, campId))),
  ]);
  const stationOf = new Map<string, string>(live.map((s) => [s.id, s.station as string]));
  for (const s of campConfig.services) stationOf.set(s.id, s.station);
  const ids = visitTests(emp[0]?.assigned, campConfig.serviceIds, campConfig.optionalServiceIds); // 0026
  const inPackage = new Set(ids.map((id) => stationOf.get(id)).filter(Boolean) as string[]);
  const doneStations = new Set(records.map((r) => r.station as string));
  const out: RequiredSignoff[] = [];
  for (const rule of config.rules) {
    const specialistId = assign[rule.station];
    if (!specialistId) continue;
    // owner 18-12-2026: a specialist signs a test that was DONE – in the package but not attended = nothing to sign
    if (rule.station === "VISION_SCREENING" ? !inPackage.has(rule.station) && !doneStations.has(rule.station) : !doneStations.has(rule.station)) continue;
    // owner 16-12-2026: nurse (manual) vision needs the specialist only when the nurse recorded vision values
    if (rule.station === "VISION_SCREENING" && ![emp[0]?.v1, emp[0]?.v2, emp[0]?.v3, emp[0]?.v4, emp[0]?.v5].some((x) => String(x ?? "").trim() !== "")) continue;
    const s = done.find((d) => d.station === rule.station);
    out.push({ station: rule.station, specialistId, specialty: rule.specialty, signed: Boolean(s), signedFileId: s?.signedFileId ?? null });
  }
  return out;
}

/** Tests still waiting for the specialist (blocks the Office Doctor's final sign-off). */
export async function pendingSpecialistStations(employeeId: string, campId: string): Promise<string[]> {
  return (await requiredSignoffs(employeeId, campId)).filter((r) => !r.signed).map((r) => r.station);
}

/** Is this user the assigned specialist for this camp's test? */
export async function isAssignedSpecialist(userId: string, campId: string, station: string): Promise<boolean> {
  const assign = await campSpecialistAssignments(campId);
  return assign[station] === userId;
}

/** Latest result of a desk for a visit, with its active report files. */
export async function latestResultFiles(employeeId: string, campId: string, station: string) {
  const rec = (
    await db
      .select()
      .from(diagnosticRecords)
      .where(and(eq(diagnosticRecords.employeeId, employeeId), eq(diagnosticRecords.campId, campId), eq(diagnosticRecords.station, station as never)))
      .orderBy(desc(diagnosticRecords.createdAt))
      .limit(1)
  )[0];
  if (!rec) return { record: null, files: [] as { id: string; originalName: string; mimeType: string; storageKey: string }[] };
  const fl = await db
    .select({ id: files.id, originalName: files.originalName, mimeType: files.mimeType, storageKey: files.storageKey, status: files.status })
    .from(files)
    .where(and(eq(files.entityType, "DIAGNOSTIC_RECORD"), eq(files.entityId, rec.id)));
  return { record: rec, files: fl.filter((f) => f.status === "ACTIVE") };
}

// ---------------------------------------------------------------- stamping onto PDFs / photos

export interface SignBlock {
  signature: { bytes: Buffer; mime: string } | null;
  name: string;
  qualification: string;
  regNo: string;
  specialty: string;
  company: string;
  signedOn: string; // DD-MM-YYYY
  stamp: { mode: string; text: string; image: { bytes: Buffer; mime: string } | null };
}

async function embed(doc: PDFDocument, img: { bytes: Buffer; mime: string } | null): Promise<PDFImage | null> {
  if (!img) return null;
  try {
    if (img.mime === "image/png") return await doc.embedPng(img.bytes);
    if (img.mime === "image/jpeg") return await doc.embedJpg(img.bytes);
  } catch {
    /* unreadable image: text only */
  }
  return null;
}

/**
 * Specialist signature block (owner 16-12-2026: "outside border is too big – make it look like a professional
 * system sign"). No box: stamp on the left, signature over a thin signature line, name in bold, qualification ·
 * specialty, Reg. No., company and a small "Digitally signed on …" line. A faint white backing keeps it readable
 * when it lands on a printed machine report.
 */
async function drawBlock(doc: PDFDocument, page: PDFPage, b: SignBlock, position: SignPosition) {
  const { width, height } = page.getSize();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const scale = Math.max(0.6, Math.min(1.4, width / 595)); // A4 width = 595 pt
  const NAVY = rgb(0, 0.15, 0.26);
  const INK = rgb(0.12, 0.16, 0.22);
  const GREY = rgb(0.42, 0.47, 0.54);
  const preview = /preview/i.test(b.signedOn);

  const stampImg = b.stamp.mode === "image" ? await embed(doc, b.stamp.image) : null;
  const sig = await embed(doc, b.signature);
  const stampD = 50 * scale;
  const gap = 8 * scale;
  const colW = 150 * scale; // text column
  const sigH = 30 * scale;
  const lines: { t: string; f: typeof font; size: number; color: ReturnType<typeof rgb> }[] = [
    { t: b.name, f: bold, size: 8.6 * scale, color: NAVY },
    { t: b.qualification ? `${b.qualification} · ${b.specialty}` : b.specialty, f: font, size: 7 * scale, color: INK },
    { t: `Reg. No.: ${b.regNo}`, f: font, size: 7 * scale, color: INK },
    { t: b.company, f: font, size: 7 * scale, color: INK },
    { t: preview ? b.signedOn : `Digitally signed on ${b.signedOn}`, f: preview ? bold : font, size: 6.2 * scale, color: preview ? rgb(0.75, 0.1, 0.1) : GREY },
  ];
  const textH = lines.reduce((t, l) => t + l.size * 1.32, 0);
  const blockH = sigH + 3 * scale + textH;
  const blockW = (stampImg ? stampD + gap : 0) + colW;
  const m = 26 * scale;
  const x = position.endsWith("left") ? m : position === "bottom-center" ? (width - blockW) / 2 : width - blockW - m;
  const y = position.startsWith("top") ? height - blockH - m : m;

  // faint backing only (no border)
  page.drawRectangle({ x: x - 4 * scale, y: y - 4 * scale, width: blockW + 8 * scale, height: blockH + 8 * scale, color: rgb(1, 1, 1), opacity: 0.85 });
  if (stampImg) page.drawImage(stampImg, { x, y: y + (blockH - stampD) / 2, width: stampD, height: stampD });
  const tx = x + (stampImg ? stampD + gap : 0);
  // signature over the line
  const lineY = y + textH + 1.5 * scale;
  if (sig) {
    const sw = Math.min(colW, (sig.width / sig.height) * sigH);
    page.drawImage(sig, { x: tx, y: lineY + 1.5 * scale, width: sw, height: sigH });
  }
  page.drawLine({ start: { x: tx, y: lineY }, end: { x: tx + colW, y: lineY }, thickness: 0.6 * scale, color: GREY });
  let ty = lineY;
  for (const l of lines) {
    let text = l.t;
    while (text.length > 3 && l.f.widthOfTextAtSize(text, l.size) > colW) text = text.slice(0, -2) + "…";
    ty -= l.size * 1.32;
    page.drawText(text, { x: tx, y: ty + l.size * 0.25, size: l.size, font: l.f, color: l.color });
  }
}

/** Signed copy of a report file (PDF or JPG/PNG photo) with the specialist's block stamped on. */
export async function stampReport(source: { bytes: Buffer; mime: string }, block: SignBlock, position: SignPosition): Promise<Buffer> {
  let doc: PDFDocument;
  if (source.mime === "application/pdf") {
    doc = await PDFDocument.load(await readablePdfBytes(source.bytes), { ignoreEncryption: true });
  } else if (source.mime === "image/png" || source.mime === "image/jpeg") {
    doc = await PDFDocument.create();
    const img = source.mime === "image/png" ? await doc.embedPng(source.bytes) : await doc.embedJpg(source.bytes);
    // Fit the photo on an A4 page (portrait or landscape to match the photo)
    const landscape = img.width > img.height;
    const [pw, ph] = landscape ? [842, 595] : [595, 842];
    const page = doc.addPage([pw, ph]);
    const s = Math.min((pw - 30) / img.width, (ph - 30) / img.height);
    page.drawImage(img, { x: (pw - img.width * s) / 2, y: (ph - img.height * s) / 2, width: img.width * s, height: img.height * s });
  } else {
    throw new Error("This report format cannot be signed. Upload it as PDF, JPG or PNG.");
  }
  const pages = doc.getPages();
  await drawBlock(doc, pages[pages.length - 1], block, position);
  return Buffer.from(await doc.save());
}

/** Vision has no uploaded file: a one-page vision report from the recorded values, then signed. */
export async function visionReportPdf(v: { name: string; uhid: string; empCode: string; date: string; rows: [string, string][] }, block: SignBlock, position: SignPosition) {
  const doc = await PDFDocument.create();
  const page = doc.addPage([595, 842]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  page.drawText("VISION SCREENING REPORT", { x: 50, y: 780, size: 16, font: bold, color: rgb(0, 0.15, 0.26) });
  page.drawText(`${v.name}  ·  UHID ${v.uhid}  ·  Emp ${v.empCode}  ·  ${v.date}`, { x: 50, y: 758, size: 10, font });
  let y = 720;
  for (const [k, val] of v.rows) {
    page.drawRectangle({ x: 50, y: y - 6, width: 495, height: 22, borderColor: rgb(0.6, 0.65, 0.72), borderWidth: 0.6 });
    page.drawText(k, { x: 58, y, size: 11, font: bold });
    page.drawText(val || "-", { x: 260, y, size: 11, font });
    y -= 22;
  }
  await drawBlock(doc, page, block, position);
  return Buffer.from(await doc.save());
}

/** Owner 14-12-2026: report page for a desk added in settings (e.g. "Vision Screening_ Computerized"), built from the
 *  desk's recorded values; the uploaded readings follow behind it. Signed on the first page. */
export async function deskReportPdf(
  v: { title: string; name: string; uhid: string; empCode: string; ageSex: string; date: string; rows: { label: string; value: string; abnormal: boolean }[]; findings: string; remark: string },
  attachments: { bytes: Buffer; mime: string }[],
  block: SignBlock,
  position: SignPosition
): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([595, 842]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const ascii = (s: string) => String(s ?? "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[–—]/g, "-").replace(/[·•]/g, "-").replace(/[^\x20-\x7e]/g, "");
  page.drawText(ascii(v.title), { x: 50, y: 780, size: 16, font: bold, color: rgb(0, 0.15, 0.26) });
  page.drawText(ascii(`${v.name}  -  UHID ${v.uhid}  -  Emp ${v.empCode}${v.ageSex ? `  -  ${v.ageSex}` : ""}  -  ${v.date}`), { x: 50, y: 758, size: 10, font });
  let y = 720;
  for (const r of v.rows) {
    page.drawRectangle({ x: 50, y: y - 6, width: 495, height: 22, borderColor: rgb(0.6, 0.65, 0.72), borderWidth: 0.6 });
    page.drawText(ascii(r.label).slice(0, 40), { x: 58, y, size: 11, font: bold });
    page.drawText(ascii(r.value || "-").slice(0, 45), { x: 300, y, size: 11, font: r.abnormal ? bold : font, color: r.abnormal ? rgb(0.75, 0.1, 0.15) : rgb(0, 0, 0) });
    if (r.abnormal) page.drawText("abnormal", { x: 490, y, size: 9, font: bold, color: rgb(0.75, 0.1, 0.15) });
    y -= 22;
  }
  const wrap = (label: string, text: string) => {
    if (!text) return;
    y -= 10;
    page.drawText(label, { x: 50, y, size: 11, font: bold });
    let line = "";
    for (const w of ascii(text).split(/\s+/)) {
      if ((line + " " + w).trim().length > 90) {
        y -= 15;
        page.drawText(line, { x: 50, y, size: 10, font });
        line = w;
      } else line = (line + " " + w).trim();
    }
    if (line) {
      y -= 15;
      page.drawText(line, { x: 50, y, size: 10, font });
    }
    y -= 6;
  };
  wrap("Findings", v.findings);
  wrap("Specialist remark", v.remark);
  if (attachments.length) page.drawText(`Machine reading attached (${attachments.length} page${attachments.length > 1 ? "s" : ""} follow).`, { x: 50, y: Math.max(y - 20, 140), size: 9, font, color: rgb(0.35, 0.4, 0.45) });
  await drawBlock(doc, page, block, position);
  // the uploaded readings behind the report page
  for (const a of attachments) {
    try {
      if (a.mime === "application/pdf") {
        const src = await PDFDocument.load(await readablePdfBytes(a.bytes), { ignoreEncryption: true });
        for (const p of await doc.copyPages(src, src.getPageIndices())) doc.addPage(p);
      } else if (a.mime === "image/png" || a.mime === "image/jpeg") {
        const img = a.mime === "image/png" ? await doc.embedPng(a.bytes) : await doc.embedJpg(a.bytes);
        const landscape = img.width > img.height;
        const [pw, ph] = landscape ? [842, 595] : [595, 842];
        const pg = doc.addPage([pw, ph]);
        const s = Math.min((pw - 30) / img.width, (ph - 30) / img.height);
        pg.drawImage(img, { x: (pw - img.width * s) / 2, y: (ph - img.height * s) / 2, width: img.width * s, height: img.height * s });
      }
    } catch {
      // an unreadable attachment never blocks the signed report page
    }
  }
  return Buffer.from(await doc.save());
}

/** Rows of an added desk's report page: its own fields (not uploads) with the recorded values. */
export function deskReportRows(fields: { key: string; label: string; type: string; abnormalValues?: string[]; normalMin?: number | null; normalMax?: number | null }[], values: Record<string, unknown>) {
  return fields
    .filter((f) => f.type !== "upload")
    .map((f) => {
      const value = String(values?.[f.key] ?? "").trim();
      const n = Number(value);
      const abnormal =
        Boolean(value) &&
        ((f.abnormalValues ?? []).includes(value) || (f.type === "number" && Number.isFinite(n) && ((f.normalMin != null && n < f.normalMin) || (f.normalMax != null && n > f.normalMax))));
      return { label: f.label, value, abnormal };
    });
}

export async function readStoredFile(storageKey: string): Promise<Buffer> {
  return getStorage().get(storageKey);
}

export { stationLabel };

/** Keeps only known tests and real specialist doctors. Owner 16-12-2026: the admin decides who signs which test –
 *  one doctor may be allotted PFT, Audio, Vision, X-ray, ECG … whatever their own specialty (it is printed on the report). */
export async function cleanAssignments(input: Record<string, string> | undefined, allowBlank: boolean): Promise<Record<string, string>> {
  const config = await loadSpecialistConfig();
  const ruleOf = new Map(config.rules.map((r) => [r.station, r]));
  const ids = Object.values(input || {}).filter(Boolean);
  const docs = ids.length
    ? await db.select({ id: users.id, specialty: users.specialty, role: users.role }).from(users).where(inArray(users.id, ids))
    : [];
  const out: Record<string, string> = {};
  for (const [station, userId] of Object.entries(input || {})) {
    const rule = ruleOf.get(station);
    if (!rule) continue;
    if (!userId) {
      if (allowBlank) out[station] = "";
      continue;
    }
    const d = docs.find((x) => x.id === userId);
    if (!d || d.role !== "SPECIALIST_DOCTOR") throw new ValidationError("Choose a specialist doctor account.");
    out[station] = userId;
  }
  return out;
}

