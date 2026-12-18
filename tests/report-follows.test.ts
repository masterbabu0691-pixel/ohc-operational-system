import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
vi.mock("@/db", () => ({ db: {} }));
import { looksAbnormal, normalizeReportFollows } from "@/lib/report-follows";

describe("Reports as attached (owner 18-12-2026)", () => {
  it("normal X-ray / PFT / audio wording is not flagged", () => {
    for (const t of ["Normal chest X-ray", "No significant abnormality detected", "NAD", "No abnormality seen. Heart size normal.", "Lung fields clear", "As per attached report", ""]) expect(looksAbnormal(t)).toBe(false);
  });
  it("findings that need the doctor are flagged", () => {
    for (const t of ["Cardiomegaly", "Right lower zone opacity", "Mild obstructive pattern", "Bilateral mild hearing loss", "Blunting of CP angle", "Abnormal ECG – sinus tachycardia"]) expect(looksAbnormal(t)).toBe(true);
  });
  it("config keeps only known report stations per camp", () => {
    expect(normalizeReportFollows({ camps: { a: ["CHEST_XRAY", "PATHOLOGY_LAB", "CHEST_XRAY"], b: [] } })).toEqual({ camps: { a: ["CHEST_XRAY"] } });
    expect(normalizeReportFollows(null)).toEqual({ camps: {} });
  });
});
