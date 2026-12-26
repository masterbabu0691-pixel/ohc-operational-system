// src/lib/combined-pdf.ts
// One PDF per employee: the A4 summary, then every report file – the SPECIALIST-SIGNED copy where one exists.
// Order (owner 16-12-2026, print sets): Summary → Lab → PFT → Audio → X-ray → ECG → Vision (incl. vision desks
// added in settings) → other added desks. A print set may hold only some parts (single page printing).
// The summary is rendered from the real print page by a headless Edge/Chrome on this computer
// (CHROME_PATH can point to it); the merge is done with pdf-lib.
import fs from "fs";
import { readablePdfBytes } from "@/lib/pdf-decrypt";
import { and, desc, eq } from "drizzle-orm";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import type { Browser } from "puppeteer-core";
import { db } from "@/db";
import JSZip from "jszip";
import { agencies, diagnosticRecords, doctorReviews, employees, files, specialistSignoffs } from "@/db/schema";
import { getStorage } from "@/lib/storage";

/** Parts of a print set, in print order. */
export const PRINT_PARTS = ["summary", "lab", "pft", "audio", "xray", "ecg", "vision", "other"] as const;
export type PrintPart = (typeof PRINT_PARTS)[number];

/** Which part a desk's report belongs to. */
export function partOfStation(station: string): PrintPart | null {
  if (station === "PATHOLOGY_LAB") return "lab";
  if (station === "SPIROMETRY_PFT") return "pft";
  if (station === "AUDIOMETRY") return "audio";
  if (station === "CHEST_XRAY") return "xray";
  if (station === "ECG") return "ecg";
  if (station === "VISION_SCREENING" || /^DESK_.*VISION/i.test(station)) return "vision";
  if (station.startsWith("DESK_")) return "other";
  return null;
}

export function findBrowser(): string | null {
  const candidates = [
    process.env.CHROME_PATH,
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "/usr/bin/google-chrome",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  ].filter(Boolean) as string[];
  return candidates.find((p) => {
    try {
      return fs.existsSync(p);
    } catch {
      return false;
    }
  }) ?? null;
}

export async function launchBrowser(): Promise<Browser> {
  // Online (Vercel) there is no installed Chrome: use the small Chromium made for cloud functions.
  if (process.env.VERCEL) {
    // Vercel runs on Amazon Linux 2023 but does not say so the way @sparticuz/chromium checks for it; without
    // this its system libraries (libnss3 …) are not unpacked. Must be set BEFORE the package is loaded.
    process.env.AWS_LAMBDA_JS_RUNTIME ??= "nodejs22.x";
    const [{ default: chromium }, puppeteer] = await Promise.all([import("@sparticuz/chromium"), import("puppeteer-core")]);
    return puppeteer.launch({
      executablePath: await chromium.executablePath(),
      args: chromium.args,
      defaultViewport: chromium.defaultViewport,
      headless: true,
    });
  }
  const exe = findBrowser();
  if (!exe) throw new Error("No Edge/Chrome found on this computer to make the PDF. Install Chrome/Edge or set CHROME_PATH.");
  const puppeteer = await import("puppeteer-core");
  return puppeteer.launch({ executablePath: exe, headless: true, args: ["--no-sandbox", "--disable-gpu"], acceptInsecureCerts: true });
}

/** The A4 summary as PDF bytes, rendered from /print/summary with the requester's own session. */
export async function summaryPdf(browser: Browser, baseUrl: string, cookieHeader: string, campId: string, employeeId: string, letterhead = true): Promise<Buffer> {
  const page = await browser.newPage();
  try {
    await page.setExtraHTTPHeaders({ cookie: cookieHeader });
    const url = `${baseUrl}/print/summary?camp=${encodeURIComponent(campId)}&ids=${encodeURIComponent(employeeId)}&lh=${letterhead ? "1" : "0"}`;
    const res = await page.goto(url, { waitUntil: "networkidle0", timeout: 60000 });
    if (!res || res.status() >= 400) throw new Error("The summary page could not be opened.");
    // the one-page fit runs in the page once React is ready (owner 17-12-2026) – wait for it (max 10 s)
    await page.waitForFunction(() => document.documentElement.dataset.fitDone === "1", { timeout: 10000 }).catch(() => {});
    await page.emulateMediaType("print");
    return Buffer.from(await page.pdf({ format: "A4", printBackground: true, preferCSSPageSize: true, margin: { top: 0, right: 0, bottom: 0, left: 0 } }));
  } finally {
    await page.close();
  }
}

/** Report files for a visit in print order: signed copy if a specialist signed, else the uploads. */
export async function reportFilesInOrder(employeeId: string, campId: string, parts?: readonly PrintPart[]) {
  const [recs, signoffs] = await Promise.all([
    db
      .select({ id: diagnosticRecords.id, station: diagnosticRecords.station, createdAt: diagnosticRecords.createdAt })
      .from(diagnosticRecords)
      .where(and(eq(diagnosticRecords.employeeId, employeeId), eq(diagnosticRecords.campId, campId)))
      .orderBy(desc(diagnosticRecords.createdAt)),
    db.select().from(specialistSignoffs).where(and(eq(specialistSignoffs.employeeId, employeeId), eq(specialistSignoffs.campId, campId))),
  ]);
  const latest = new Map<string, string>();
  for (const r of recs) if (!latest.has(r.station)) latest.set(r.station, r.id);
  const out: { station: string; fileId: string }[] = [];
  const want = new Set<string>(parts ?? PRINT_PARTS);
  const stations = Array.from(new Set([...latest.keys(), ...signoffs.map((x) => x.station)]))
    .filter((st) => {
      const p = partOfStation(st);
      return p !== null && want.has(p);
    })
    .sort((a, b) => PRINT_PARTS.indexOf(partOfStation(a)!) - PRINT_PARTS.indexOf(partOfStation(b)!) || a.localeCompare(b));
  for (const station of stations) {
    const signed = signoffs.find((s) => s.station === station);
    if (signed?.signedFileId) {
      out.push({ station, fileId: signed.signedFileId });
      continue;
    }
    const recId = latest.get(station);
    if (!recId) continue;
    const fl = await db
      .select({ id: files.id, status: files.status, uploadedAt: files.uploadedAt })
      .from(files)
      .where(and(eq(files.entityType, "DIAGNOSTIC_RECORD"), eq(files.entityId, recId)));
    for (const f of fl.filter((x) => x.status === "ACTIVE").sort((a, b) => +a.uploadedAt - +b.uploadedAt)) out.push({ station, fileId: f.id });
  }
  return out;
}

async function appendFile(target: PDFDocument, fileId: string) {
  const f = (await db.select({ key: files.storageKey, mime: files.mimeType }).from(files).where(eq(files.id, fileId)).limit(1))[0];
  if (!f) return;
  const bytes = await getStorage().get(f.key);
  if (f.mime === "application/pdf") {
    // protected lab PDFs are decrypted first – otherwise their pages come out blank (17-12-2026)
    const src = await PDFDocument.load(await readablePdfBytes(bytes), { ignoreEncryption: true });
    const pages = await target.copyPages(src, src.getPageIndices());
    pages.forEach((p) => target.addPage(p));
  } else if (f.mime === "image/png" || f.mime === "image/jpeg") {
    const img = f.mime === "image/png" ? await target.embedPng(bytes) : await target.embedJpg(bytes);
    const landscape = img.width > img.height;
    const [pw, ph] = landscape ? [842, 595] : [595, 842];
    const page = target.addPage([pw, ph]);
    const s = Math.min((pw - 30) / img.width, (ph - 30) / img.height);
    page.drawImage(img, { x: (pw - img.width * s) / 2, y: (ph - img.height * s) / 2, width: img.width * s, height: img.height * s });
  }
  // other formats (e.g. WEBP) are skipped: they cannot be placed in a PDF
}

/** Summary + reports merged into one PDF. */
/** The watermark for a download by a client login (HR / client coordinator); none for Vyora staff. */
export async function watermarkFor(user: { role: string; name: string }, clientId: string): Promise<string | undefined> {
  const { isClientScoped } = await import("@/lib/policy");
  if (!isClientScoped(user.role)) return undefined;
  const { clients } = await import("@/db/schema");
  const c = (await db.select({ n: clients.name }).from(clients).where(eq(clients.id, clientId)).limit(1))[0];
  return clientWatermark(user.name, c?.n);
}

/** Text for files a client login downloads: who, when (IST) – so a leaked copy can be traced. */
export function clientWatermark(userName: string, clientName: string | null | undefined) {
  const when = new Date().toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" });
  return `Confidential – downloaded by ${userName}${clientName ? ` (${clientName})` : ""} on ${when} – Vyora Healthcare Pvt. Ltd.`;
}

/** Small grey line at the foot of every page + in the file properties. */
async function stampWatermark(doc: PDFDocument, text: string) {
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const safe = text.replace(/[^ -~]/g, "-"); // standard PDF fonts: plain characters only
  for (const page of doc.getPages()) {
    const { width } = page.getSize();
    const size = 6.5;
    const w = font.widthOfTextAtSize(safe, size);
    page.drawText(safe, { x: Math.max(8, (width - w) / 2), y: 6, size, font, color: rgb(0.45, 0.47, 0.5), opacity: 0.85 });
  }
  doc.setSubject(safe);
  doc.setProducer("Vyora Healthcare OHC");
}

/** "Agency: <name>" for the vision page, or null (no agency, or the client hides agency names on reports). */
async function visionAgencyLabel(employeeId: string, campId: string): Promise<string | null> {
  const { clientReportOptions } = await import("@/lib/report-options");
  const opts = await clientReportOptions(campId);
  if (opts?.hideAgencyName) return null;
  const row = (
    await db.select({ name: agencies.name }).from(employees).innerJoin(agencies, eq(agencies.id, employees.agencyId)).where(eq(employees.id, employeeId)).limit(1)
  )[0];
  return row?.name ? `Agency: ${row.name}` : null;
}

/** Agency line at the top right of the first page of a vision report (white box so it stays readable). */
async function stampAgency(doc: PDFDocument, pageIndex: number, label: string) {
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const safe = label.normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^ -~]/g, "-").slice(0, 80);
  const page = doc.getPage(pageIndex);
  const { width, height } = page.getSize();
  const size = 8.5;
  const w = bold.widthOfTextAtSize(safe, size);
  const x = Math.max(20, width - 24 - w);
  const y = height - 15; // top edge, above most report letterheads
  page.drawRectangle({ x: x - 4, y: y - 4, width: w + 8, height: size + 8, color: rgb(1, 1, 1), borderColor: rgb(0.6, 0.65, 0.72), borderWidth: 0.6 });
  page.drawText(safe, { x, y, size, font: bold, color: rgb(0, 0.15, 0.26) });
}

export async function buildEmployeePdf(summary: Buffer | null, employeeId: string, campId: string, watermark?: string, parts?: readonly PrintPart[]): Promise<{ pdf: Buffer; reports: number }> {
  const out = await PDFDocument.create();
  if (summary) {
    const sum = await PDFDocument.load(summary);
    (await out.copyPages(sum, sum.getPageIndices())).forEach((p) => out.addPage(p));
  }
  const list = await reportFilesInOrder(employeeId, campId, parts);
  // Owner 21-12-2026: agency name on the VISION pages only (lab / audio reports already show the agency).
  const agency = list.some((r) => partOfStation(r.station) === "vision") ? await visionAgencyLabel(employeeId, campId) : null;
  for (const r of list) {
    try {
      const before = out.getPageCount();
      await appendFile(out, r.fileId);
      // Owner 20-12-2026: agency name on the vision report, so hard-copy sets can be sorted agency-wise.
      // Stamped at print time, so reports signed earlier get it too (the saved signed file is not changed).
      if (agency && partOfStation(r.station) === "vision") for (let pg = before; pg < out.getPageCount(); pg++) await stampAgency(out, pg, agency);
    } catch (err) {
      console.error("[combined pdf] skipped file", r.fileId, err);
    }
  }
  if (watermark) await stampWatermark(out, watermark);
  return { pdf: Buffer.from(await out.save()), reports: list.length };
}

/**
 * ZIP of one combined PDF per SIGNED employee of a camp. `cookieHeader` lets the browser open the
 * print page: the staff member's session, or the server's own print pass (client report link).
 */
/** Signed reports of a camp (for counting parts). */
export async function signedReportCount(campId: string): Promise<number> {
  const r = await db.select({ id: employees.id }).from(employees).innerJoin(doctorReviews, eq(doctorReviews.employeeId, employees.id)).where(and(eq(employees.campId, campId), eq(doctorReviews.isSigned, true)));
  return r.length;
}

/** `part` (1-based) of `size` reports – big camps are downloaded in parts (each finishes in time). */
export async function buildCampZip(campId: string, baseUrl: string, cookieHeader: string, slice?: { part: number; size: number }): Promise<{ zip: Buffer; count: number }> {
  const all = await db
    .select({ id: employees.id, uhid: employees.uhid, name: employees.fullName })
    .from(employees)
    .innerJoin(doctorReviews, eq(doctorReviews.employeeId, employees.id))
    .where(and(eq(employees.campId, campId), eq(doctorReviews.isSigned, true)))
    .orderBy(employees.uhid);
  const list = slice ? all.slice((slice.part - 1) * slice.size, slice.part * slice.size) : all;
  if (list.length === 0) return { zip: Buffer.alloc(0), count: 0 };
  const zip = new JSZip();
  const browser = await launchBrowser();
  try {
    for (const e of list) {
      const summary = await summaryPdf(browser, baseUrl, cookieHeader, campId, e.id);
      const { pdf } = await buildEmployeePdf(summary, e.id, campId);
      zip.file(`${e.uhid}_${e.name.replace(/[^A-Za-z0-9]+/g, "_")}.pdf`.replace(/_+\.pdf$/, ".pdf"), pdf);
    }
  } finally {
    await browser.close();
  }
  return { zip: await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" }), count: list.length };
}
