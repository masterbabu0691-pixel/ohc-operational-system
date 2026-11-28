// src/app/r/[token]/page.tsx — client's secure report page (no login). Shows only counts and download buttons.
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { camps, clients, doctorReviews, employees } from "@/db/schema";
import { resolveReportLink } from "@/lib/report-links";

export const dynamic = "force-dynamic";

export default async function ReportLinkPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const link = await resolveReportLink(token);
  if (!link) {
    return (
      <div style={{ maxWidth: 520, margin: "40px auto", padding: 28, border: "1px solid #e2e8f0", borderRadius: 16, fontFamily: "Arial, sans-serif" }}>
        <h1 style={{ fontSize: 20, color: "#002642" }}>Link not valid</h1>
        <p style={{ fontSize: 14, color: "#475569" }}>This report link has expired or was stopped. Please ask Vyora Healthcare for a new link.</p>
      </div>
    );
  }
  const info = (await db.select({ camp: camps.name, client: clients.name }).from(camps).innerJoin(clients, eq(camps.clientId, clients.id)).where(eq(camps.id, link.campId)).limit(1))[0];
  const signed = (
    await db
      .select({ id: employees.id })
      .from(employees)
      .innerJoin(doctorReviews, eq(doctorReviews.employeeId, employees.id))
      .where(and(eq(employees.campId, link.campId), eq(doctorReviews.isSigned, true)))
  ).length;
  const btn = { display: "block", textAlign: "center" as const, padding: "14px 18px", borderRadius: 12, fontWeight: 700, fontSize: 15, textDecoration: "none", marginTop: 12 };
  return (
    <div style={{ maxWidth: 520, margin: "40px auto", padding: 28, border: "1px solid #e2e8f0", borderRadius: 16, fontFamily: "Arial, sans-serif", color: "#0f172a" }}>
      <div style={{ fontSize: 12, fontWeight: 700, color: "#008C8C", letterSpacing: 1 }}>VYORA HEALTHCARE – MEDICAL REPORTS</div>
      <h1 style={{ fontSize: 22, color: "#002642", margin: "8px 0 4px" }}>{info?.client}</h1>
      <div style={{ fontSize: 14, color: "#475569" }}>{info?.camp}</div>
      <div style={{ marginTop: 16, padding: 12, background: "#f1f5f9", borderRadius: 10, fontSize: 14 }}>
        Signed reports available: <b>{signed}</b>
        <br />
        Link valid until: <b>{link.expiresAt.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "Asia/Kolkata" })}</b>
      </div>
      <a href={`/api/public/report-link/${token}/pdfs`} style={{ ...btn, background: "#002642", color: "#fff" }}>
        Download all employee reports (PDF, ZIP)
      </a>
      <a href={`/api/public/report-link/${token}/excel`} style={{ ...btn, background: "#fff", color: "#002642", border: "1px solid #cbd5e1" }}>
        Download camp Excel
      </a>
      <p style={{ fontSize: 12, color: "#64748b", marginTop: 16 }}>
        The ZIP is prepared when you click and always contains the latest signed reports – it can take a minute for large camps. Please keep this link
        confidential.
      </p>
    </div>
  );
}
