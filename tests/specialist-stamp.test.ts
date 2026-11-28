import { describe, expect, it, vi } from "vitest";
vi.mock("@/db", () => ({ db: {} }));
import { PDFDocument } from "pdf-lib";
import { stampReport, visionReportPdf, type SignBlock } from "@/lib/specialist-signoff";
import { mergeSpecialistConfig } from "@/lib/specialist-config";

// 1x1 PNG
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
const block: SignBlock = {
  signature: { bytes: PNG, mime: "image/png" },
  name: "TEST Dr Specialist",
  qualification: "MD",
  regNo: "TEST-SP-1",
  specialty: "Pulmonologist",
  company: "Vyora Healthcare Pvt. Ltd.",
  signedOn: "27-11-2026",
  stamp: { mode: "image", text: "", image: { bytes: PNG, mime: "image/png" } },
};

describe("specialist signature stamped onto reports", () => {
  it("signs a PDF report on a copy (same page count, still a valid PDF)", async () => {
    const src = await PDFDocument.create();
    src.addPage([595, 842]);
    src.addPage([595, 842]);
    const signed = await stampReport({ bytes: Buffer.from(await src.save()), mime: "application/pdf" }, block, "bottom-right");
    const out = await PDFDocument.load(signed);
    expect(out.getPageCount()).toBe(2);
    expect(signed.length).toBeGreaterThan(1000);
  });

  it("turns a photo (PNG/JPG) into a signed A4 PDF page", async () => {
    const signed = await stampReport({ bytes: PNG, mime: "image/png" }, { ...block, stamp: { mode: "none", text: "", image: null } }, "top-left");
    expect((await PDFDocument.load(signed)).getPageCount()).toBe(1);
  });

  it("refuses formats it cannot sign", async () => {
    await expect(stampReport({ bytes: Buffer.from("x"), mime: "image/webp" }, block, "bottom-right")).rejects.toThrow(/PDF, JPG or PNG/);
  });

  it("makes a signed vision report page from the recorded values", async () => {
    const pdf = await visionReportPdf({ name: "TEST", uhid: "U1", empCode: "E1", date: "27-11-2026", rows: [["Distance R", "6/6"]] }, block, "bottom-center");
    expect((await PDFDocument.load(pdf)).getPageCount()).toBe(1);
  });
});

describe("specialist configuration", () => {
  it("defaults: PFT→Pulmonologist, Audio→ENT, ECG→Cardiologist, Vision→Ophthalmologist; Radiologist available", () => {
    const c = mergeSpecialistConfig(null);
    expect(c.rules.map((r) => `${r.station}:${r.specialty}`)).toEqual([
      "SPIROMETRY_PFT:Pulmonologist",
      "AUDIOMETRY:ENT Specialist",
      "ECG:Cardiologist / Physician",
      "VISION_SCREENING:Ophthalmologist",
    ]);
    expect(c.specialties).toContain("Radiologist");
  });
  it("Super Admin edits are kept; unknown desks and bad positions are cleaned", () => {
    const c = mergeSpecialistConfig({ specialties: ["Dermatologist"], rules: [{ station: "CHEST_XRAY", specialty: "Radiologist", position: "middle" }, { station: "NOPE", specialty: "x", position: "top-left" }] });
    expect(c.specialties).toEqual(["Dermatologist"]);
    expect(c.rules).toEqual([{ station: "CHEST_XRAY", specialty: "Radiologist", position: "bottom-right" }]);
  });
});

describe("Vyora's round stamp is upload-only", () => {
  it("an old 'drawn' setting becomes the uploaded image, or no stamp when none is uploaded", async () => {
    const { mergeSiteSettings } = await import("@/lib/site-settings");
    expect(mergeSiteSettings({ stampMode: "drawn" }).stampMode).toBe("none");
    expect(mergeSiteSettings({ stampMode: "drawn", stampImageFileId: "fil_1" }).stampMode).toBe("image");
    expect(mergeSiteSettings({ stampMode: "image" }).stampMode).toBe("none");
    expect(mergeSiteSettings(null).stampMode).toBe("none");
  });
});
