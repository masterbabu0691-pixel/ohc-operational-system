// src/app/api/billing/invoice/[id]/route.ts
// HR download of an invoice PDF (?format=pdf, &lh=0 without letterhead) or the person-wise annexure Excel
// (?format=xlsx), fetched from the CRM for the signed-in person's own company only.
import { NextResponse } from "next/server";
import { AuthError, requireUser } from "@/lib/authz";
import { writeAudit } from "@/lib/audit";
import { isClientScoped } from "@/lib/policy";
import { ValidationError } from "@/lib/action-errors";
import { crmRaw } from "@/lib/crm-link";

export const runtime = "nodejs";

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireUser(["CLIENT_HR", "CLIENT_COORDINATOR", "SUPER_ADMIN", "ADMIN"]);
    const { id } = await ctx.params;
    const u = new URL(req.url);
    const clientId = isClientScoped(user.role) ? user.assignedClientId : u.searchParams.get("client");
    if (!clientId) return NextResponse.json({ error: "Choose a company." }, { status: 400 });
    const format = u.searchParams.get("format") === "xlsx" ? "xlsx" : "pdf";
    const res = await crmRaw("file", { ohcClientId: clientId, invoiceId: id, format, letterhead: u.searchParams.get("lh") !== "0" });
    if (!res.ok) {
      const msg = ((await res.json().catch(() => null)) as { error?: string } | null)?.error ?? "The invoice could not be downloaded.";
      return NextResponse.json({ error: msg }, { status: res.status === 422 ? 404 : 502 });
    }
    await writeAudit(user, { action: "BILLING_INVOICE_DOWNLOADED", entityType: "INVOICE", entityId: id, newState: { format } });
    return new NextResponse(res.body, {
      headers: {
        "Content-Type": res.headers.get("content-type") ?? "application/octet-stream",
        "Content-Disposition": res.headers.get("content-disposition") ?? `attachment; filename="invoice.${format}"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (e) {
    if (e instanceof AuthError) return NextResponse.json({ error: e.message }, { status: 401 });
    if (e instanceof ValidationError) return NextResponse.json({ error: e.message }, { status: 503 });
    console.error("[billing download]", e);
    return NextResponse.json({ error: "The invoice could not be downloaded." }, { status: 500 });
  }
}
