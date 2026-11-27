// src/app/api/legacy-attachments/[recordId]/[index]/route.ts
// Older diagnostic photos were stored inside the record as text (data URLs). Screens now show
// only a link; the image is decoded and sent ONLY when the link is opened.
import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { diagnosticRecords } from "@/db/schema";
import { AuthError, assertCampAccess, requireUser } from "@/lib/authz";
import { writeAudit } from "@/lib/audit";
import { MRD_READ_ROLES, hasRole, stationReadRoles, type Station } from "@/lib/policy";
import { loadDesk } from "@/lib/desk-store";

export const runtime = "nodejs";

export async function GET(_req: Request, ctx: { params: Promise<{ recordId: string; index: string }> }) {
  try {
    const { recordId, index } = await ctx.params;
    const user = await requireUser();
    const rec = (
      await db
        .select({ campId: diagnosticRecords.campId, station: diagnosticRecords.station, attachmentUrls: diagnosticRecords.attachmentUrls })
        .from(diagnosticRecords)
        .where(eq(diagnosticRecords.id, recordId))
        .limit(1)
    )[0];
    if (!rec) return NextResponse.json({ error: "Not found." }, { status: 404 });
    await assertCampAccess(user, rec.campId);
    if (!hasRole(user.role, stationReadRoles(rec.station as Station, await loadDesk(rec.station))) && !hasRole(user.role, MRD_READ_ROLES)) {
      return NextResponse.json({ error: "You are not authorized to view this file." }, { status: 403 });
    }

    const url = (rec.attachmentUrls ?? [])[Number(index)];
    const m = typeof url === "string" ? /^data:(image\/(?:jpeg|png|webp)|application\/pdf);base64,(.+)$/.exec(url) : null;
    if (!m) return NextResponse.json({ error: "Attachment not found." }, { status: 404 });

    await writeAudit(user, { action: "FILE_VIEWED", entityType: "LEGACY_ATTACHMENT", entityId: `${recordId}:${index}` });
    const bytes = Buffer.from(m[2], "base64");
    return new Response(new Uint8Array(bytes), {
      headers: {
        "Content-Type": m[1],
        "Content-Length": String(bytes.length),
        "Cache-Control": "private, max-age=3600",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.code === "UNAUTHENTICATED" ? 401 : 403 });
    }
    console.error("[legacy attachment]", err);
    return NextResponse.json({ error: "Could not open the attachment." }, { status: 500 });
  }
}
