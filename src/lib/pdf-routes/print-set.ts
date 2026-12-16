// Served through /api/pdf/[...parts] as /api/pdf/print-set (owner 16-12-2026: print centre).
// Report SETS for several employees in ONE PDF, each set in print order (Summary → Lab → PFT → Audio → X-ray →
// ECG → Vision → other desks), or only the chosen parts (single page printing). Signed reports only.
// Every employee printed is recorded (report_prints) so staff see who is still "print pending".
import { NextResponse } from "next/server";
import { and, eq, inArray } from "drizzle-orm";
import { nanoid } from "nanoid";
import { PDFDocument } from "pdf-lib";
import { db } from "@/db";
import { doctorReviews, employees, reportPrints } from "@/db/schema";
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
    const parts = (url.searchParams.get("parts") || PRINT_PARTS.join(",")).split(",").filter((p): p is PrintPart => (PRINT_PARTS as readonly string[]).includes(p));
    const user = await requireUser(PRINT_CENTRE_ROLES);
    if (!campId || !ids.length) return NextResponse.json({ error: "Choose a camp and employees." }, { status: 400 });
    if (!parts.length) return NextResponse.json({ error: "Choose at least one part to print." }, { status: 400 });
    await assertCampAccess(user, campId);

    // signed employees of THIS camp only, in UHID order
    const rows = await db
      .select({ id: employees.id, uhid: employees.uhid })
      .from(employees)
      .innerJoin(doctorReviews, eq(doctorReviews.employeeId, employees.id))
      .where(and(eq(employees.campId, campId), inArray(employees.id, ids), eq(doctorReviews.isSigned, true)))
      .orderBy(employees.uhid);
    if (!rows.length) return NextResponse.json({ error: "None of these employees has a signed report yet." }, { status: 400 });

    const out = await PDFDocument.create();
    const base = process.env.INTERNAL_BASE_URL || url.origin;
    const browser = parts.includes("summary") ? await launchBrowser() : null;
    const printed: string[] = [];
    try {
      for (const e of rows) {
        const summary = browser ? await summaryPdf(browser, base, req.headers.get("cookie") || "", campId, e.id) : null;
        const { pdf } = await buildEmployeePdf(summary, e.id, campId, undefined, parts.filter((p) => p !== "summary"));
        const doc = await PDFDocument.load(pdf);
        if (doc.getPageCount() === 0) continue; // nothing of the chosen parts for this person
        (await out.copyPages(doc, doc.getPageIndices())).forEach((p) => out.addPage(p));
        printed.push(e.id);
      }
    } finally {
      await browser?.close();
    }
    if (!printed.length) return NextResponse.json({ error: "Nothing to print for the chosen parts." }, { status: 400 });

    const name = clinicianDisplayName(user);
    await db.insert(reportPrints).values(printed.map((employeeId) => ({ id: `rpr_${nanoid(12)}`, employeeId, campId, parts, printedById: user.id, printedByName: name })));
    await writeAudit(user, { action: "REPORT_SETS_PRINTED", entityType: "CAMP", entityId: campId, newState: { employees: printed, parts } });
    out.setProducer("Vyora Healthcare OHC");
    const bytes = await out.save();
    return new Response(new Uint8Array(bytes), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename="report_sets_${printed.length}.pdf"`,
        "Cache-Control": "private, no-store",
        "X-Printed": String(printed.length),
        "X-Skipped": String(ids.length - printed.length),
      },
    });
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.code === "UNAUTHENTICATED" ? 401 : 403 });
    const ref = errorRef();
    console.error(`[print set] ref=${ref}`, err);
    return NextResponse.json({ error: `Could not build the print set. Please try again. (Ref: ${ref})` }, { status: 500 });
  }
}
