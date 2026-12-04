// Served through /api/pdf/[...parts] (one function holds the PDF maker – smaller deployments).
// Client report link (no login): ZIP of all SIGNED employee PDFs of the camp, built now (latest reports).
import { NextResponse } from "next/server";
import { writeAudit } from "@/lib/audit";
import { buildCampZip, signedReportCount } from "@/lib/combined-pdf";

const PART_SIZE = 100;
import { createPrintPass, PRINT_PASS_COOKIE } from "@/lib/print-pass";
import { linkActor, recordLinkDownload, resolveReportLink } from "@/lib/report-links";


export async function reportLinkPdfs(req: Request, token: string) {
  const link = await resolveReportLink(token);
  if (!link) return NextResponse.json({ error: "This link has expired or is not valid. Please ask Vyora Healthcare for a new one." }, { status: 404 });
  try {
    const url = new URL(req.url);
    const base = process.env.INTERNAL_BASE_URL || url.origin;
    // 04-12-2026: big camps in parts – the link first shows a small page with one download per part
    const total = await signedReportCount(link.campId);
    const parts = Math.max(1, Math.ceil(total / PART_SIZE));
    const part = Number(url.searchParams.get("part")) || 0;
    if (parts > 1 && (!part || part < 1 || part > parts)) {
      const items = Array.from({ length: parts }, (_, i) => i + 1)
        .map((p) => `<li><a href="?part=${p}">Part ${p} – reports ${(p - 1) * PART_SIZE + 1} to ${Math.min(p * PART_SIZE, total)}</a></li>`)
        .join("");
      return new Response(
        `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Medical reports</title>
        <style>body{font-family:system-ui,sans-serif;max-width:560px;margin:40px auto;padding:0 16px;color:#002642}a{display:block;padding:12px 14px;margin:8px 0;border-radius:12px;background:#008C8C;color:#fff;text-decoration:none;font-weight:700}li{list-style:none}ul{padding:0}</style></head>
        <body><h2>Medical reports – ${total} employees</h2><p>The reports come in ${parts} parts. Download each part (one ZIP each):</p><ul>${items}</ul><p style="font-size:12px;color:#64748b">Vyora Healthcare Pvt. Ltd. · Confidential medical information</p></body></html>`,
        { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "private, no-store" } }
      );
    }
    // The server's own 5-minute pass to render the summaries of this camp (signed only).
    const pass = await createPrintPass(link.campId);
    const { zip, count } = await buildCampZip(link.campId, base, `${PRINT_PASS_COOKIE}=${pass}`, parts > 1 ? { part, size: PART_SIZE } : undefined);
    if (count === 0) return NextResponse.json({ error: "No signed reports yet." }, { status: 404 });
    await recordLinkDownload(link.id);
    await writeAudit(linkActor(link.id), { action: "REPORT_LINK_PDFS_DOWNLOADED", entityType: "CAMP", entityId: link.campId, newState: { linkId: link.id, employees: count } });
    return new Response(new Uint8Array(zip), {
      headers: { "Content-Type": "application/zip", "Content-Disposition": `attachment; filename="medical_reports_${link.campId}${parts > 1 ? `_part${part}of${parts}` : ""}.zip"`, "Cache-Control": "private, no-store" },
    });
  } catch (err) {
    console.error("[report link pdfs]", err);
    return NextResponse.json({ error: "Could not prepare the reports. Please try again later." }, { status: 500 });
  }
}
