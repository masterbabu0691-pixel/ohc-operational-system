// src/app/api/reports/camp-excel/route.ts — client Excel report (5 sheets) for one camp.
// Super Admin, MRD officer, Camp Coordinator, and the client's own HR (own camps only). Audited.
import { NextResponse } from "next/server";
import { AuthError, assertCampAccess, requireUser } from "@/lib/authz";
import { writeAudit } from "@/lib/audit";
import { EXCEL_ROLES } from "@/lib/policy";
import { buildCampExcel } from "@/lib/camp-excel";
import { watermarkFor } from "@/lib/combined-pdf";

export const runtime = "nodejs";

export async function GET(req: Request) {
  try {
    const campId = new URL(req.url).searchParams.get("camp") || "";
    const user = await requireUser(EXCEL_ROLES);
    if (!campId) return NextResponse.json({ error: "Choose a camp." }, { status: 400 });
    const camp = await assertCampAccess(user, campId);
    const { buffer, fileName, count } = await buildCampExcel(campId, { watermark: await watermarkFor(user, camp.clientId) });
    await writeAudit(user, { action: "CAMP_EXCEL_DOWNLOADED", entityType: "CAMP", entityId: campId, newState: { employees: count } });
    return new Response(new Uint8Array(buffer), {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${fileName}"`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.code === "UNAUTHENTICATED" ? 401 : 403 });
    console.error("[camp excel]", err);
    return NextResponse.json({ error: "Could not build the Excel report." }, { status: 500 });
  }
}
