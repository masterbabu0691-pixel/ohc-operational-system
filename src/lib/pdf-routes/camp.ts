// Served through /api/pdf/[...parts] (one function holds the PDF maker – smaller deployments).
// src/app/api/reports/camp-pdfs/route.ts — ZIP of combined PDFs (one per employee) for a camp.
// Only employees whose final report is signed. Same roles as printing; client HR: own camps.
import { errorRef } from "@/lib/action-errors";
import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import JSZip from "jszip";
import { db } from "@/db";
import { doctorReviews, employees } from "@/db/schema";
import { AuthError, assertCampAccess, requireUser } from "@/lib/authz";
import { writeAudit } from "@/lib/audit";
import { PRINT_ROLES } from "@/lib/policy";
import { buildEmployeePdf, launchBrowser, summaryPdf, watermarkFor } from "@/lib/combined-pdf";


/** Reports per ZIP part – each part finishes well inside the 5-minute limit. */
const ZIP_PART_SIZE = 100;

export async function campPdfs(req: Request) {
  try {
    const url = new URL(req.url);
    const campId = url.searchParams.get("camp") || "";
    const user = await requireUser(PRINT_ROLES);
    if (!campId) return NextResponse.json({ error: "Choose a camp." }, { status: 400 });
    const camp = await assertCampAccess(user, campId);
    const watermark = await watermarkFor(user, camp.clientId);
    const list = await db
      .select({ id: employees.id, uhid: employees.uhid, name: employees.fullName })
      .from(employees)
      .innerJoin(doctorReviews, eq(doctorReviews.employeeId, employees.id))
      .where(and(eq(employees.campId, campId), eq(doctorReviews.isSigned, true)))
      .orderBy(employees.uhid);
    // 04-12-2026: big camps in parts (one part = up to `size` reports, so each download finishes in time)
    const size = Math.min(Math.max(Number(url.searchParams.get("size")) || ZIP_PART_SIZE, 10), 150);
    const parts = Math.max(1, Math.ceil(list.length / size));
    if (url.searchParams.get("info") === "1") return NextResponse.json({ total: list.length, size, parts });
    if (list.length === 0) return NextResponse.json({ error: "No signed reports in this camp yet." }, { status: 404 });
    const part = Number(url.searchParams.get("part")) || 0;
    if (parts > 1 && (!part || part < 1 || part > parts)) {
      return NextResponse.json({ error: `This camp has ${list.length} signed reports – download them in ${parts} parts (part=1…${parts}).` }, { status: 400 });
    }
    if (part) list.splice(0, list.length, ...list.slice((part - 1) * size, part * size));
    const base = process.env.INTERNAL_BASE_URL || url.origin;
    const zip = new JSZip();
    const browser = await launchBrowser();
    try {
      for (const e of list) {
        const summary = await summaryPdf(browser, base, req.headers.get("cookie") || "", campId, e.id);
        const { pdf } = await buildEmployeePdf(summary, e.id, campId, watermark);
        zip.file(`${e.uhid}_${e.name.replace(/[^A-Za-z0-9]+/g, "_")}.pdf`.replace(/_+\.pdf$/, ".pdf"), pdf);
      }
    } finally {
      await browser.close();
    }
    const buf = await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
    await writeAudit(user, { action: "CAMP_PDFS_DOWNLOADED", entityType: "CAMP", entityId: campId, newState: { employees: list.length, ...(part ? { part, parts } : {}) } });
    return new Response(new Uint8Array(buf), {
      headers: { "Content-Type": "application/zip", "Content-Disposition": `attachment; filename="camp_${campId}_reports${part ? `_part${part}of${parts}` : ""}.zip"`, "Cache-Control": "private, no-store" },
    });
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.code === "UNAUTHENTICATED" ? 401 : 403 });
    const ref = errorRef();
    console.error(`[camp pdfs] ref=${ref}`, err);
    return NextResponse.json({ error: `Could not build the PDFs. Please try again. (Ref: ${ref})` }, { status: 500 });
  }
}
