// Client report link (no login): ZIP of all SIGNED employee PDFs of the camp, built now (latest reports).
import { NextResponse } from "next/server";
import { writeAudit } from "@/lib/audit";
import { buildCampZip } from "@/lib/combined-pdf";
import { createPrintPass, PRINT_PASS_COOKIE } from "@/lib/print-pass";
import { linkActor, recordLinkDownload, resolveReportLink } from "@/lib/report-links";

export const runtime = "nodejs";
export const maxDuration = 300;

export async function GET(req: Request, { params }: { params: Promise<{ token: string }> }) {
  const link = await resolveReportLink((await params).token);
  if (!link) return NextResponse.json({ error: "This link has expired or is not valid. Please ask Vyora Healthcare for a new one." }, { status: 404 });
  try {
    const base = process.env.INTERNAL_BASE_URL || new URL(req.url).origin;
    // The server's own 5-minute pass to render the summaries of this camp (signed only).
    const pass = await createPrintPass(link.campId);
    const { zip, count } = await buildCampZip(link.campId, base, `${PRINT_PASS_COOKIE}=${pass}`);
    if (count === 0) return NextResponse.json({ error: "No signed reports yet." }, { status: 404 });
    await recordLinkDownload(link.id);
    await writeAudit(linkActor(link.id), { action: "REPORT_LINK_PDFS_DOWNLOADED", entityType: "CAMP", entityId: link.campId, newState: { linkId: link.id, employees: count } });
    return new Response(new Uint8Array(zip), {
      headers: { "Content-Type": "application/zip", "Content-Disposition": `attachment; filename="medical_reports_${link.campId}.zip"`, "Cache-Control": "private, no-store" },
    });
  } catch (err) {
    console.error("[report link pdfs]", err);
    return NextResponse.json({ error: "Could not prepare the reports. Please try again later." }, { status: 500 });
  }
}
