// src/lib/pdf-decrypt.ts
// Labs (e.g. all 404 lab reports on live, 17-12-2026) send PROTECTED PDFs: they open fine for reading, but
// pdf-lib cannot decrypt, so pages copied into a print set / combined PDF came out BLANK. Protected files are
// opened with @cantoo/pdf-lib (empty user password – these files only carry an owner password) and saved
// unprotected before merging. Anything that cannot be opened is returned unchanged.
import { PDFDocument as DecryptingPdf } from "@cantoo/pdf-lib";

/** True when the PDF carries an /Encrypt dictionary (looked for in the trailer area and the whole file). */
export function isProtectedPdf(bytes: Uint8Array): boolean {
  const buf = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return buf.subarray(Math.max(0, buf.length - 4096)).includes("/Encrypt") || buf.includes("/Encrypt");
}

/** Bytes pdf-lib can copy pages from: decrypted when protected, otherwise the original bytes. */
export async function readablePdfBytes(bytes: Uint8Array): Promise<Uint8Array> {
  if (!isProtectedPdf(bytes)) return bytes;
  try {
    const doc = await DecryptingPdf.load(bytes, { password: "" });
    return await doc.save();
  } catch (err) {
    console.error("[pdf decrypt] could not open a protected PDF – merged as it is", err);
    return bytes;
  }
}
