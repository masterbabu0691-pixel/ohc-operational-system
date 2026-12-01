// src/app/api/files/route.ts
// Upload a clinical file (multipart/form-data). The file goes to the configured file storage;
// only its record is stored in the database. Authorization is checked per desk and camp.
import { NextResponse } from "next/server";
import { nanoid } from "nanoid";
import { db } from "@/db";
import { files } from "@/db/schema";
import { AuthError, assertEmployeeInCamp, requireStationWrite } from "@/lib/authz";
import { writeAudit } from "@/lib/audit";
import { MAX_UPLOAD_BYTES, detectFileType, getStorage, sha256Hex, storageKeyFor } from "@/lib/storage";
import type { Station } from "@/lib/policy";
import { loadDesk } from "@/lib/desk-store";

export const runtime = "nodejs";

// Which desk may upload which kind of file.
const KIND_STATIONS: Record<string, readonly Station[]> = {
  DIAGNOSTIC_REPORT: ["CHEST_XRAY", "ECG", "SPIROMETRY_PFT", "AUDIOMETRY"],
  LAB_REPORT: ["PATHOLOGY_LAB"],
};

// Vercel accepts at most 4.5 MB per request; the camp server / this PC take up to 20 MB.
const UPLOAD_LIMIT = process.env.VERCEL ? 4 * 1024 * 1024 : MAX_UPLOAD_BYTES;
const TOO_LARGE = `File is larger than ${UPLOAD_LIMIT / 1024 / 1024} MB – scan or photograph it at a lower size and try again.`;

function fail(status: number, error: string) {
  return NextResponse.json({ success: false, error }, { status });
}

export async function POST(req: Request) {
  try {
    const declared = Number(req.headers.get("content-length") || 0);
    if (declared > UPLOAD_LIMIT + 64 * 1024) return fail(413, TOO_LARGE);

    const form = await req.formData();
    const kind = String(form.get("kind") || "");
    const station = String(form.get("station") || "") as Station;
    const campId = String(form.get("campId") || "");
    const employeeId = String(form.get("employeeId") || "");
    const file = form.get("file");

    // Desks added in settings take reports when "allow report / photo" is ticked.
    const desk = kind === "DIAGNOSTIC_REPORT" ? await loadDesk(station) : undefined;
    const accepted = KIND_STATIONS[kind]?.includes(station) || Boolean(desk?.active && desk.allowReport);
    if (!accepted) return fail(400, "This file type is not accepted at this desk.");
    if (!(file instanceof File)) return fail(400, "No file received.");

    const { user, camp } = await requireStationWrite(station, campId);
    await assertEmployeeInCamp(user, employeeId, campId);

    const bytes = Buffer.from(await file.arrayBuffer());
    if (bytes.length === 0) return fail(400, "The file is empty.");
    if (bytes.length > UPLOAD_LIMIT) return fail(413, TOO_LARGE);
    const type = detectFileType(bytes);
    if (!type) return fail(415, "Only PDF, JPG, PNG or WEBP files are accepted.");

    const id = `fil_${nanoid(14)}`;
    const storageKey = storageKeyFor(id);
    await getStorage().put(storageKey, bytes);

    const record = {
      id,
      kind,
      storageKey,
      originalName: (file.name || `upload.${type.ext}`).slice(0, 200),
      mimeType: type.mime,
      sizeBytes: bytes.length,
      sha256: sha256Hex(bytes),
      clientId: camp.clientId,
      campId,
      employeeId,
      station,
      // Lab reports are read/OCR'd in the background (Phase 3B).
      processingStatus: kind === "LAB_REPORT" ? "QUEUED" : "NONE",
      uploadedBy: user.id,
      uploadedByName: user.name,
    };
    await db.insert(files).values(record);
    await writeAudit(user, {
      action: "FILE_UPLOADED",
      entityType: "FILE",
      entityId: id,
      newState: { kind, station, campId, employeeId, name: record.originalName, mime: type.mime, size: bytes.length, sha256: record.sha256 },
    });

    return NextResponse.json({ success: true, file: { id, name: record.originalName, mimeType: type.mime, sizeBytes: bytes.length } });
  } catch (err) {
    if (err instanceof AuthError) return fail(err.code === "UNAUTHENTICATED" ? 401 : 403, err.message);
    console.error("[file upload]", err);
    return fail(500, "Upload failed. Please try again.");
  }
}
