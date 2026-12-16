// src/app/api/specialist/preview/route.ts — unsigned preview of the report a specialist is about to sign
// (owner 16-12-2026: "how can I sign without seeing the report?"). Same page as the signed one, without signature
// or stamp, marked as preview. Assigned specialist of that camp + test, or Super Admin / Admin.
import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { users } from "@/db/schema";
import { AuthError, assertCampAccess, requireUser } from "@/lib/authz";
import { ValidationError } from "@/lib/action-errors";
import { writeAudit } from "@/lib/audit";
import { isAssignedSpecialist } from "@/lib/specialist-signoff";
import { loadSpecialistConfig } from "@/lib/specialist-config";
import { loadSiteSettings } from "@/lib/site-settings";
import { buildSpecialistReport } from "@/lib/specialist-report";

export const runtime = "nodejs";

export async function GET(req: Request) {
  try {
    const user = await requireUser(["SPECIALIST_DOCTOR", "SUPER_ADMIN", "ADMIN"]);
    const u = new URL(req.url);
    const campId = u.searchParams.get("campId") ?? "";
    const employeeId = u.searchParams.get("employeeId") ?? "";
    const station = u.searchParams.get("station") ?? "";
    if (!campId || !employeeId || !station) return NextResponse.json({ error: "Missing camp, person or test." }, { status: 400 });
    if (user.role === "SPECIALIST_DOCTOR") {
      if (!(await isAssignedSpecialist(user.id, campId, station))) return NextResponse.json({ error: "You are not the assigned specialist for this test." }, { status: 403 });
    } else await assertCampAccess(user, campId);
    const [config, site] = await Promise.all([loadSpecialistConfig(), loadSiteSettings()]);
    const rule = config.rules.find((r) => r.station === station);
    if (!rule) return NextResponse.json({ error: "This test does not take a specialist sign-off." }, { status: 400 });
    const me = user.role === "SPECIALIST_DOCTOR" ? (await db.select().from(users).where(eq(users.id, user.id)).limit(1))[0] : null;
    const { pdf } = await buildSpecialistReport(
      { employeeId, campId, station, fileId: u.searchParams.get("fileId") ?? undefined },
      {
        signature: null,
        name: me?.name ?? "Specialist",
        qualification: me?.qualification ?? "",
        regNo: me?.registrationNumber ?? "—",
        specialty: me?.specialty || rule.specialty,
        company: site.companyName,
        signedOn: "PREVIEW – NOT SIGNED YET",
        stamp: { mode: "none", text: "", image: null },
      },
      rule.position,
    );
    await writeAudit(user, { action: "SPECIALIST_REPORT_PREVIEWED", entityType: "EMPLOYEE", entityId: employeeId, newState: { campId, station } });
    return new NextResponse(new Uint8Array(pdf), {
      headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="preview-${station.toLowerCase()}.pdf"`, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" },
    });
  } catch (e) {
    if (e instanceof AuthError) return NextResponse.json({ error: e.message }, { status: 401 });
    if (e instanceof ValidationError) return NextResponse.json({ error: e.message }, { status: 422 });
    console.error("[specialist preview]", e);
    return NextResponse.json({ error: "The preview could not be made." }, { status: 500 });
  }
}
