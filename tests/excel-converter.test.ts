// Excel converter: client layouts -> standard rows (synthetic data shaped like the real client files).
import { describe, it, expect } from "vitest";
import { buildPlace, findHeaderRow, guessSheet, standardSheet, testWordsFor, testsInText, type ParsedSheet, type TestDef } from "@/lib/excel-converter";

const cat = [
  { id: "xray", name: "Chest X-Ray (PA View)", code: "SRV_XRAY", station: "CHEST_XRAY" },
  { id: "pft", name: "Spirometry / PFT", code: "SRV_PFT", station: "SPIROMETRY_PFT" },
  { id: "pfr", name: "Peak Flow (PFR)", code: "SRV_PFR", station: "SPIROMETRY_PFT" },
  { id: "audio", name: "Pure Tone Audiometry", code: "SRV_AUDIOMETRY", station: "AUDIOMETRY" },
  { id: "zinc", name: "Zinc (Serum)", code: "SRV_ZINC", station: "PATHOLOGY_LAB" },
];
const tests: TestDef[] = cat.map((t) => ({ id: t.id, name: t.name, code: t.code, words: testWordsFor(t) }));

describe("test words", () => {
  it("reads combined and abbreviated test names", () => {
    expect(testsInText("X-RAY+PFT", tests).sort()).toEqual(["pft", "xray"]);
    expect(testsInText("S-ZINC", tests)).toEqual(["zinc"]);
    expect(testsInText("Serum Zinc Test", tests)).toEqual(["zinc"]);
    expect(testsInText("AUDIOMETRY", tests)).toEqual(["audio"]);
    expect(testsInText("X-RAY & PFT", tests).sort()).toEqual(["pft", "xray"]);
  });
  it("PFT is not Peak Flow", () => {
    expect(testsInText("PFT", tests)).toEqual(["pft"]);
    expect(testsInText("PEFR", tests)).toEqual(["pfr"]);
  });
});

const sheet = (file: string, sheetName: string, rows: unknown[][]): ParsedSheet => {
  const h = findHeaderRow(rows);
  return { file, sheet: sheetName, headerRow: h, headers: rows[h].map(String), rows: rows.slice(h + 1) };
};

describe("converter", () => {
  const main = sheet("SITE CONTRACT MEDICAL.xls", "MEDICAL", [
    [523],
    ["SR.NO", "EmpCode", "EmpName", "Deptartment", "DOB", "BloodGroup", "Gender", "ContractorName", "Serum Zinc Test", "X-RAY", "AUDIOMETRY"],
    [1, "ABC0001", "Ramesh Kumar Patel", "Stores", 32874, "B+", "M", "Shree Services", "", "X-RAY", ""],
    [2, "ABC0002", "Suresh Shah", "Quality", 30000, "NA", "N", "Shree Services", "Serum Zinc Test", "", "AUDIOMETRY"],
    [3, "ABC0002", "Suresh Shah", "Quality", 30000, "NA", "N", "Shree Services", "", "", ""],
  ]);
  const list = sheet("SITE EMPLOYEES X-RAY PFT LIST.xls", "Sheet1", [
    ["", "", "", "", ""],
    ["SR.NO", "EmpCode", "FullName", "DeptName", "X-RAY+PFT"],
    [1, 10001, "Anita Desai", "Admin", ""],
    [2, 10002, "Kiran Joshi", "Admin", "DONE"],
  ]);
  const plans = [guessSheet(main, tests), guessSheet(list, tests)];
  plans.forEach((p) => (p.place = "Site"));

  it("guesses sheets and columns", () => {
    expect(plans[0].kind).toBe("main");
    expect(plans[0].columns.find((c) => c.header === "ContractorName")?.role).toBe("agency");
    expect(plans[0].columns.find((c) => c.header === "X-RAY")?.role).toBe("test");
    expect(plans[1].kind).toBe("testList");
    expect(plans[1].testIds.sort()).toEqual(["pft", "xray"]);
    expect(plans[1].columns.find((c) => c.header === "X-RAY+PFT")?.role).toBe("testStatus");
  });

  it("merges lists, skips DONE, flags gender, removes duplicates", () => {
    const rows = buildPlace(plans, [main, list], tests, "Site");
    expect(rows).toHaveLength(4); // 2 contractors (duplicate merged) + 2 staff
    const r1 = rows.find((r) => r.fields.empCode === "ABC0001")!;
    expect([...r1.tests]).toEqual(["xray"]);
    const r2 = rows.find((r) => r.fields.empCode === "ABC0002")!;
    expect([...r2.tests].sort()).toEqual(["audio", "zinc"]);
    expect(r2.notes.join()).toMatch(/Gender missing/);
    expect(r2.notes.join()).toMatch(/Appears twice/);
    const anita = rows.find((r) => r.fields.empCode === "10001")!;
    expect([...anita.tests].sort()).toEqual(["pft", "xray"]);
    expect(anita.notes.join()).toMatch(/Only in test list/);
    const kiran = rows.find((r) => r.fields.empCode === "10002")!;
    expect([...kiran.tests]).toEqual([]);
    expect(kiran.notes.join()).toMatch(/already done/);
  });

  it("standard sheet has one Y column per used test and a check note", () => {
    const rows = buildPlace(plans, [main, list], tests, "Site");
    const std = standardSheet(rows, tests);
    expect(std.head[0]).toBe("Emp Code");
    expect(std.head).toContain("Chest X-Ray (PA View)");
    expect(std.head[std.head.length - 1]).toBe("Check note");
    const xi = std.head.indexOf("Chest X-Ray (PA View)");
    expect(std.body.find((b) => b[0] === "ABC0001")?.[xi]).toBe("Y");
  });
});

describe("no false matches", () => {
  it("AUDIOMETRY never means SGPT (PTA inside SGPT ALT)", () => {
    const more = [...cat, { id: "sgpt", name: "SGPT (ALT)", code: "SRV_SGPT", station: "PATHOLOGY_LAB" }, { id: "sgot", name: "SGOT (AST)", code: "SRV_SGOT", station: "PATHOLOGY_LAB" }];
    const t2: TestDef[] = more.map((t) => ({ id: t.id, name: t.name, code: t.code, words: testWordsFor(t) }));
    expect(testsInText("AUDIOMETRY", t2)).toEqual(["audio"]);
    expect(testsInText("SGPT", t2)).toEqual(["sgpt"]);
    expect(testsInText("X-RAY+PFT/AUDIOMETRY/S-ZINC", t2).sort()).toEqual(["audio", "pft", "xray", "zinc"]);
  });
});
