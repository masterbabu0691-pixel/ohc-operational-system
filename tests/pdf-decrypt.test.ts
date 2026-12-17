import { describe, expect, it } from "vitest";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { PDFDocument as Cantoo, StandardFonts as CantooFonts } from "@cantoo/pdf-lib";
import { isProtectedPdf, readablePdfBytes } from "@/lib/pdf-decrypt";

/** A protected PDF like the labs send: opens without a password, owner password set. */
async function protectedPdf(text: string, algorithm: "AES-128" | "RC4-128" = "AES-128"): Promise<Uint8Array> {
  const doc = await Cantoo.create();
  const page = doc.addPage([300, 200]);
  page.drawText(text, { x: 20, y: 100, size: 14, font: await doc.embedFont(CantooFonts.Helvetica) });
  doc.encrypt({ userPassword: "", ownerPassword: "lab-owner-secret", permissions: { printing: "highResolution", copying: false, modifying: false }, algorithm, ...(algorithm === "RC4-128" ? { allowWeakCryptography: true } : {}) });
  return doc.save();
}

async function textOf(bytes: Uint8Array): Promise<string> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const doc = await pdfjs.getDocument({ data: new Uint8Array(bytes) }).promise;
  const page = await doc.getPage(1);
  return (await page.getTextContent()).items.map((x) => ("str" in x ? x.str : "")).join("");
}

/** The same merge the print set does. */
async function merged(source: Uint8Array): Promise<Uint8Array> {
  const out = await PDFDocument.create();
  const src = await PDFDocument.load(source, { ignoreEncryption: true });
  (await out.copyPages(src, src.getPageIndices())).forEach((p) => out.addPage(p));
  return out.save();
}

describe("protected lab PDFs in print sets (owner 17-12-2026: lab report missing)", () => {
  it.each(["AES-128", "RC4-128"] as const)("%s: a protected PDF merged as before loses its text; decrypted first it keeps it", async (algorithm) => {
    const lab = await protectedPdf("Haemoglobin 14.2 g/dL", algorithm);
    expect(isProtectedPdf(lab)).toBe(true);
    expect(await textOf(lab)).toContain("Haemoglobin");
    expect(await textOf(await merged(lab))).not.toContain("Haemoglobin");
    const fixed = await readablePdfBytes(lab);
    expect((await PDFDocument.load(fixed, { ignoreEncryption: true })).isEncrypted).toBe(false);
    expect(await textOf(await merged(fixed))).toContain("Haemoglobin 14.2");
  });
  it("ordinary PDFs are passed through unchanged", async () => {
    const doc = await PDFDocument.create();
    doc.addPage().drawText("Normal spirometry", { x: 20, y: 100, font: await doc.embedFont(StandardFonts.Helvetica) });
    const plain = await doc.save();
    expect(await readablePdfBytes(plain)).toBe(plain);
  });
  it("broken data is returned as it is (never throws)", async () => {
    const junk = new TextEncoder().encode("%PDF-1.4 /Encrypt nonsense");
    expect(await readablePdfBytes(junk)).toBe(junk);
  });
});
