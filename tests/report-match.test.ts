import { describe, expect, it } from "vitest";
import { matchReport, nameFits, reportImpression, type MatchCandidate } from "@/lib/report-match";

const people: MatchCandidate[] = [
  { id: "e1", code: "ADH0083", name: "PATEL RAMESH KANTIBHAI", uhid: "VYOHC-2026-000083", kit: "397518915" },
  { id: "e2", code: "ADH0096", name: "SHAH SURESH", uhid: "VYOHC-2026-000096", kit: "397518910" },
  { id: "e3", code: "ADH0102", name: "PARMAR MAHESH", uhid: "VYOHC-2026-000102", kit: "397518488P" },
  { id: "e4", code: "ADH1001", name: "SOLANKI VIJAY", uhid: null, kit: null },
  { id: "e5", code: "ADH1002", name: "SOLANKI VIJAY", uhid: null, kit: null },
  { id: "e6", code: "00125", name: "DESAI AMIT", uhid: null, kit: "000123456" },
];

describe("report matching (spec rules A–E)", () => {
  it("1. right barcode + right name → SURE", () => {
    const r = matchReport("rep.pdf", "Patient Name : Mr. RAMESH K PATEL  Barcode 397518915", people);
    expect(r.status).toBe("SURE");
    expect(r.employeeId).toBe("e1");
    expect(r.rule).toContain("kit barcode");
  });
  it("2. right barcode + another name → CONFLICT", () => {
    const r = matchReport("rep.pdf", "Patient Name : SURESH SHAH  Barcode 397518915", people);
    expect(r.status).toBe("CONFLICT");
    expect(r.employeeId).toBeNull();
  });
  it("3. kit number saved for nobody → UNREGISTERED_BARCODE, never decided by name", () => {
    const r = matchReport("rep.pdf", "Patient Name : RAMESH PATEL Barcode 397519999", people);
    expect(r.status).toBe("UNREGISTERED_BARCODE");
    expect(r.employeeId).toBeNull();
    expect(r.suggestions).toContain("e1");
  });
  it("4. same name for two people → SAME_NAME", () => {
    expect(matchReport("VIJAY SOLANKI.pdf", "", people).status).toBe("SAME_NAME");
  });
  it("D. name only → CHECK (never SURE)", () => {
    const r = matchReport("RAMESH PATEL XRAY.pdf", "", people);
    expect(r.status).toBe("CHECK");
    expect(r.employeeId).toBe("e1");
  });
  it("identifiers of two people → CONFLICT", () => {
    expect(matchReport("x.pdf", "397518915 397518910", people).status).toBe("CONFLICT");
  });
  it("UHID + name → SURE; employee code + name → SURE", () => {
    expect(matchReport("x.pdf", "VYOHC-2026-000096 SURESH SHAH", people).employeeId).toBe("e2");
    expect(matchReport("ADH0102_MAHESH PARMAR.pdf", "", people).status).toBe("SURE");
  });
  it("tube-sticker kit (397518488P) matches by its 9-digit main number", () => {
    expect(matchReport("x.pdf", "Barcode 397518488 MAHESH PARMAR", people).employeeId).toBe("e3");
  });
  it("leading zeros kept: 000123456 matches, 123456 does not", () => {
    expect(matchReport("x.pdf", "Barcode 000123456 AMIT DESAI", people).employeeId).toBe("e6");
    expect(matchReport("x.pdf", "Barcode 123456 AMIT DESAI", people).rule).toBe("name only");
  });
  it("employee code must be a whole token (ADH0083 not inside ADH00830)", () => {
    expect(matchReport("x.pdf", "ADH00830 RAMESH PATEL", people).rule).toBe("name only");
  });
  it("identifier, no name on the file (machine export) → SURE; with another name → CONFLICT", () => {
    expect(matchReport("ADH0096.pdf", "", people).status).toBe("SURE");
    expect(matchReport("scan001.pdf", "397518910", people).employeeId).toBe("e2");
    expect(matchReport("ADH0096_RAMESH_PATEL.pdf", "", people).status).toBe("CONFLICT");
  });
  it("nothing usable → NOT_FOUND", () => {
    expect(matchReport("IMG_0001.jpg", "", people).status).toBe("NOT_FOUND");
  });
  it("name rule", () => {
    expect(nameFits("Mr RAMESH PATEL", "PATEL RAMESH KANTIBHAI")).toBe(true);
    expect(nameFits("RAMESH SHAH", "PATEL RAMESH KANTIBHAI")).toBe(false);
    expect(nameFits("", "PATEL RAMESH")).toBeNull();
  });
  it("impression is read, never invented", () => {
    expect(reportImpression("Findings ... IMPRESSION: No active lung lesion. Dr. X")).toBe("No active lung lesion.");
    expect(reportImpression("no conclusion printed here")).toBe("");
  });
});
