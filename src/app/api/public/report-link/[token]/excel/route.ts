// Client report link (no login): the camp's client Excel, latest data.
import { NextResponse } from "next/server";
import { writeAudit } from "@/lib/audit";
import { buildCampExcel } from "@/lib/camp-excel";
import { linkActor, recordLinkDownload, resolveReportLink } from "@/lib/report-links";

export const runtime = "nodejs";

export async function GET(_req: Request, { params }: { params: Promise<{ token: string }> }) {
  const link = await resolveReportLink((await params).token);
  if (!link) return NextResponse.json({ error: "This link has expired or is not valid. Please ask Vyora Healthcare for a new one." }, { status: 404 });
  try {
    const xl = await buildCampExcel(link.campId);
    await recordLinkDownload(link.id);
    await writeAudit(linkActor(link.id), { action: "REPORT_LINK_EXCEL_DOWNLOADED", entityType: "CAMP", entityId: link.campId, newState: { linkId: link.id } });
    return new Response(new Uint8Array(xl.buffer), {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${xl.fileName}"`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch (err) {
    console.error("[report link excel]", err);
    return NextResponse.json({ error: "Could not prepare the Excel. Please try again later." }, { status: 500 });
  }
}
