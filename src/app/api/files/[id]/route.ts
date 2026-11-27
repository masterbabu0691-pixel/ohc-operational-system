// src/app/api/files/[id]/route.ts
// View / download a stored clinical file. Opened on demand (as a link), so screens never
// reload images or PDFs again and again. Every view is checked and logged.
import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { files } from "@/db/schema";
import { AuthError, assertCampAccess, requireUser } from "@/lib/authz";
import { writeAudit } from "@/lib/audit";
import { ADMIN_ROLES, MRD_READ_ROLES, hasRole, isClientScoped, stationReadRoles, type Station } from "@/lib/policy";
import { loadDesk } from "@/lib/desk-store";
import { getStorage, safeDownloadName } from "@/lib/storage";
import { isAssignedSpecialist } from "@/lib/specialist-signoff";

export const runtime = "nodejs";

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params;
    const user = await requireUser();
    const file = (await db.select().from(files).where(eq(files.id, id)).limit(1))[0];
    if (!file) return NextResponse.json({ error: "File not found." }, { status: 404 });

    // Tenant isolation first, then role: desk readers for desk files, MRD readers for records.
    if (file.campId) await assertCampAccess(user, file.campId);
    // A doctor's saved signature: the doctor, admins and Vyora staff only — never client logins.
    const allowed =
      file.kind === "STAMP"
        ? hasRole(user.role, ADMIN_ROLES)
        : file.kind === "SIGNATURE"
        ? file.entityId === user.id || hasRole(user.role, ADMIN_ROLES) || (hasRole(user.role, MRD_READ_ROLES) && !isClientScoped(user.role))
        : (file.station && hasRole(user.role, stationReadRoles(file.station as Station, await loadDesk(file.station)))) ||
          hasRole(user.role, MRD_READ_ROLES) ||
          // The assigned specialist opens the reports of that camp's test (to review and sign).
          Boolean(user.role === "SPECIALIST_DOCTOR" && file.campId && file.station && (await isAssignedSpecialist(user.id, file.campId, file.station)));
    if (!allowed) return NextResponse.json({ error: "You are not authorized to view this file." }, { status: 403 });

    const bytes = await getStorage().get(file.storageKey);
    await writeAudit(user, { action: "FILE_VIEWED", entityType: "FILE", entityId: file.id });

    return new Response(new Uint8Array(bytes), {
      headers: {
        "Content-Type": file.mimeType,
        "Content-Length": String(bytes.length),
        "Content-Disposition": `inline; filename="${safeDownloadName(file.originalName)}"`,
        "Cache-Control": "private, max-age=3600",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.code === "UNAUTHENTICATED" ? 401 : 403 });
    }
    console.error("[file view]", err);
    return NextResponse.json({ error: "Could not open the file." }, { status: 500 });
  }
}
