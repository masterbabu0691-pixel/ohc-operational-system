// src/lib/upload-client.ts
// Browser-side helper: sends one file to /api/files and returns its id. Used by the desks.
export interface UploadedFile {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
}

export async function uploadClinicalFile(
  file: Blob,
  meta: { kind: "DIAGNOSTIC_REPORT" | "LAB_REPORT"; station: string; campId: string; employeeId: string; name?: string }
): Promise<UploadedFile> {
  const form = new FormData();
  const name = meta.name ?? (file instanceof File ? file.name : "photo.jpg");
  form.append("file", file, name);
  form.append("kind", meta.kind);
  form.append("station", meta.station);
  form.append("campId", meta.campId);
  form.append("employeeId", meta.employeeId);
  const res = await fetch("/api/files", { method: "POST", body: form });
  const body = await res.json().catch(() => ({}));
  if (res.status === 413 && !body.error) throw new Error("File is too large for the online system (max 4 MB) – scan or photograph it at a lower size.");
  if (!res.ok || !body.success) throw new Error(body.error || `Upload failed (${res.status}).`);
  return body.file as UploadedFile;
}

/** Link that opens a stored file on demand (not re-downloaded on every screen refresh). */
export const fileUrl = (id: string) => `/api/files/${encodeURIComponent(id)}`;
