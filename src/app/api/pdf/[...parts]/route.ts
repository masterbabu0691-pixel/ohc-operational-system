// src/app/api/pdf/[...parts]/route.ts
// ONE online function for every PDF download, so the 64 MB cloud Chrome is shipped once per deployment instead
// of three times (owner 02-12-2026: Vercel Functions Storage grew to 6.6 GB). The old addresses stay the same –
// next.config.ts rewrites them here:
//   /api/reports/employee-pdf?camp&employee   -> employee   (login, own client only)
//   /api/reports/camp-pdfs?camp               -> camp       (login, own client only)
//   /api/public/report-link/<token>/pdfs      -> report-link/<token>   (client's secure link, no login)
//   /api/pdf/print-set?camp&ids&parts         -> print-set (print centre, Vyora staff only)
import { NextResponse } from "next/server";
import { employeePdf } from "@/lib/pdf-routes/employee";
import { campPdfs } from "@/lib/pdf-routes/camp";
import { reportLinkPdfs } from "@/lib/pdf-routes/report-link";
import { printSetPdf } from "@/lib/pdf-routes/print-set";

export const runtime = "nodejs";
export const maxDuration = 300;

export async function GET(req: Request, { params }: { params: Promise<{ parts: string[] }> }) {
  const [kind, token] = (await params).parts ?? [];
  if (kind === "employee") return employeePdf(req);
  if (kind === "camp") return campPdfs(req);
  if (kind === "print-set") return printSetPdf(req);
  if (kind === "report-link" && token) return reportLinkPdfs(req, token);
  return NextResponse.json({ error: "Not found." }, { status: 404 });
}
