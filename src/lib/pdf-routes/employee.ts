// Served through /api/pdf/[...parts] (one function holds the PDF maker – smaller deployments).
// src/app/api/reports/employee-pdf/route.ts — one employee's combined PDF (A4 summary + all reports,
// specialist-signed copies where signed). Client logins: only after the Office Doctor has signed.
import { errorRef } from "@/lib/action-errors";
import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { doctorReviews, employees } from "@/db/schema";
import { AuthError, assertCampAccess, assertEmployeeInCamp, requireUser } from "@/lib/authz";
import { writeAudit } from "@/lib/audit";
import { PRINT_ROLES, isClientScoped } from "@/lib/policy";
import { buildEmployeePdf, launchBrowser, summaryPdf, watermarkFor } from "@/lib/combined-pdf";


export async function employeePdf(req: Request) {
  try {
    const url = new URL(req.url);
    const campId = url.searchParams.get("camp") || "";
    const employeeId = url.searchParams.get("employee") || "";
    const user = await requireUser(PRINT_ROLES);
    if (!campId || !employeeId) return NextResponse.json({ error: "Choose a camp and an employee." }, { status: 400 });
    const camp = await assertCampAccess(user, campId);
    await assertEmployeeInCamp(user, employeeId, campId);
    const review = (await db.select({ signed: doctorReviews.isSigned }).from(doctorReviews).where(eq(doctorReviews.employeeId, employeeId)).limit(1))[0];
    if (isClientScoped(user.role) && !review?.signed) {
      return NextResponse.json({ error: "This employee's final report is not signed yet." }, { status: 403 });
    }
    const emp = (await db.select({ uhid: employees.uhid, name: employees.fullName }).from(employees).where(and(eq(employees.id, employeeId), eq(employees.campId, campId))).limit(1))[0];
    const base = process.env.INTERNAL_BASE_URL || url.origin;
    const browser = await launchBrowser();
    try {
      const summary = await summaryPdf(browser, base, req.headers.get("cookie") || "", campId, employeeId);
      const { pdf, reports } = await buildEmployeePdf(summary, employeeId, campId, await watermarkFor(user, camp.clientId));
      await writeAudit(user, { action: "EMPLOYEE_PDF_DOWNLOADED", entityType: "EMPLOYEE", entityId: employeeId, newState: { campId, reports } });
      const safe = `${emp?.uhid || employeeId}_${(emp?.name || "").replace(/[^A-Za-z0-9]+/g, "_")}`.replace(/_+$/, "");
      return new Response(new Uint8Array(pdf), {
        headers: { "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="${safe}_medical_report.pdf"`, "Cache-Control": "private, no-store" },
      });
    } finally {
      await browser.close();
    }
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.code === "UNAUTHENTICATED" ? 401 : 403 });
    const ref = errorRef();
    console.error(`[employee pdf] ref=${ref}`, err);
    return NextResponse.json({ error: `Could not build the PDF. Please try again. (Ref: ${ref})` }, { status: 500 });
  }
}
