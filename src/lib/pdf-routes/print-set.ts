// Served through /api/pdf/[...parts] as /api/pdf/print-set (owner 16-12-2026: print centre).
// Report SETS for several employees in ONE PDF, each set in print order (Summary → Lab → PFT → Audio → X-ray →
// ECG → Vision → other desks), or only the chosen parts (single page printing). Signed reports only.
// Owner 17-12-2026: building the file does NOT mark anyone printed (a cancelled print dialog / failed download was
// counted). The screen asks "Printed OK?" afterwards and records it with markReportSetsPrinted. X-Included = the
// employees that have pages in this file.
// Owner 17-12-2026: format=zip → one PDF per employee in folders per agency (bulk Download). A printing vendor
// (PRINT_VENDOR) gets the same, rendered with the server's own print pass, every page watermarked
// "For printing only – <vendor>", recorded as "Printed by <vendor>".
import { NextResponse } from "next/server";
import { and, eq, inArray } from "drizzle-orm";
import { PDFDocument } from "pdf-lib";
import { db } from "@/db";
import JSZip from "jszip";
import { agencies, doctorReviews, employees } from "@/db/schema";
import { createPrintPass, PRINT_PASS_COOKIE } from "@/lib/print-pass";
import { AuthError, assertCampAccess, requireUser } from "@/lib/authz";
import { writeAudit } from "@/lib/audit";
import { errorRef } from "@/lib/action-errors";
import { PRINT_CENTRE_ROLES } from "@/lib/policy";
import { PRINT_PARTS, buildEmployeePdf, launchBrowser, summaryPdf, type PrintPart } from "@/lib/combined-pdf";
import { clinicianDisplayName } from "@/lib/authz";

/** Employees per request – each summary is rendered by the cloud browser; the screen sends batches. */
export const PRINT_SET_MAX = 10;

export async function printSetPdf(req: Request) {
  try {
    const url = new URL(req.url);
    const campId = url.searchParams.get("camp") || "";
    const ids = Array.from(new Set((url.searchParams.get("ids") || "").split(",").map((x) => x.trim()).filter(Boolean))).slice(0, PRINT_SET_MAX);
    const asZip = url.searchParams.get("format") === "zip";
    // owner 26-12-2026: lh=0 → summary without our letterhead (printed on pre-printed letterhead paper)
    const letterhead = url.searchParams.get("lh") !== "0";
    const parts = (url.searchParams.get("parts") || PRINT_PARTS.join(",")).split(",").filter((p): p is PrintPart => (PRINT_PARTS as readonly string[]).includes(p));
    const user = await requireUser(PRINT_CENTRE_ROLES);
    if (!campId || !ids.length) return NextResponse.json({ error: "Choose a camp and employees." }, { status: 400 });
    if (!parts.length) return NextResponse.json({ error: "Choose at least one part to print." }, { status: 400 });
    await assertCampAccess(user, campId);

    // signed employees of THIS camp only, in UHID order
    const rows = await db
      .select({ id: employees.id, uhid: employees.uhid, empCode: employees.empCode, name: employees.fullName, agency: agencies.name })
      .from(employees)
      .innerJoin(doctorReviews, eq(doctorReviews.employeeId, employees.id))
      .leftJoin(agencies, eq(agencies.id, employees.agencyId))
      .where(and(eq(employees.campId, campId), inArray(employees.id, ids), eq(doctorReviews.isSigned, true)))
      .orderBy(agencies.name, employees.empCode); // owner 21-12-2026: agency-wise
    if (!rows.length) return NextResponse.json({ error: "None of these employees has a signed report yet." }, { status: 400 });

    const vendor = user.role === "PRINT_VENDOR";
    const name0 = clinicianDisplayName(user);
    const when = new Date().toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" });
    const watermark = vendor ? `For printing only – ${name0} – ${when} – Vyora Healthcare Pvt. Ltd.` : undefined;
    // the vendor never opens the summary page itself: the server renders it with its own 5-minute print pass
    const cookie = vendor ? `${PRINT_PASS_COOKIE}=${await createPrintPass(campId)}` : req.headers.get("cookie") || "";
    const out = await PDFDocument.create();
    const zip = asZip ? new JSZip() : null;
    const safe = (t: string | null | undefined) => String(t ?? "").replace(/[^A-Za-z0-9]+/g, "_").replace(/^_+|_+$/g, "") || "x";
    const base = process.env.INTERNAL_BASE_URL || url.origin;
    const browser = parts.includes("summary") ? await launchBrowser() : null;
    const printed: string[] = [];
    try {
      for (const e of rows) {
        const summary = browser ? await summaryPdf(browser, base, cookie, campId, e.id, letterhead) : null;
        const { pdf } = await buildEmployeePdf(summary, e.id, campId, watermark, parts.filter((p) => p !== "summary"));
        const doc = await PDFDocument.load(pdf);
        if (doc.getPageCount() === 0) continue; // nothing of the chosen parts for this person
        if (zip) zip.file(`${safe(e.agency) === "x" ? "Direct_Payroll" : safe(e.agency)}/${safe(e.uhid)}_${safe(e.empCode)}_${safe(e.name)}.pdf`, pdf);
        else (await out.copyPages(doc, doc.getPageIndices())).forEach((p) => out.addPage(p));
        printed.push(e.id);
      }
    } finally {
      await browser?.close();
    }
    if (!printed.length) return NextResponse.json({ error: "Nothing to print for the chosen parts." }, { status: 400 });

    await writeAudit(user, { action: vendor ? "REPORT_SET_FILE_BUILT_BY_VENDOR" : "REPORT_SET_FILE_BUILT", entityType: "CAMP", entityId: campId, newState: { employees: printed, parts, format: asZip ? "zip" : "pdf" } });
    if (zip) {
      const bytes = await zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
      return new Response(bytes as unknown as BodyInit, {
        headers: { "Content-Type": "application/zip", "Content-Disposition": `attachment; filename="report_sets_${printed.length}.zip"`, "Cache-Control": "private, no-store", "X-Printed": String(printed.length), "X-Skipped": String(ids.length - printed.length), "X-Included": printed.join(",") },
      });
    }
    out.setProducer("Vyora Healthcare OHC");
    const bytes = await out.save();
    return new Response(new Uint8Array(bytes), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename="report_sets_${printed.length}.pdf"`,
        "Cache-Control": "private, no-store",
        "X-Printed": String(printed.length),
        "X-Skipped": String(ids.length - printed.length),
        "X-Included": printed.join(","),
      },
    });
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.code === "UNAUTHENTICATED" ? 401 : 403 });
    const ref = errorRef();
    console.error(`[print set] ref=${ref}`, err);
    return NextResponse.json({ error: `Could not build the print set. Please try again. (Ref: ${ref})` }, { status: 500 });
  }
}
