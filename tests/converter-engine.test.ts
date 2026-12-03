// Converter v2 engine – synthetic data only (owner rules 03-12-2026).
import { describe, it, expect } from "vitest";
import { consolidate, cleanCode, type SheetConfig, type ColumnConfig } from "@/lib/converter/engine";
import { DEFAULT_VALUE_WORDS, cellState, combinedStates } from "@/lib/converter/values";
import { detectHeader, tableFrom, type RawSheet } from "@/lib/converter/read";
import { suggestColumn, suggestSheet } from "@/lib/converter/mapping";
import { testWordsFor, testsInText } from "@/lib/excel-converter";

const cat = [
  { id: "xray", name: "Chest X-Ray (PA View)", code: "SRV_XRAY", station: "CHEST_XRAY" },
  { id: "pft", name: "Spirometry / PFT", code: "SRV_PFT", station: "SPIROMETRY_PFT" },
  { id: "audio", name: "Pure Tone Audiometry", code: "SRV_AUDIOMETRY", station: "AUDIOMETRY" },
  { id: "zinc", name: "Zinc (Serum)", code: "SRV_ZINC", station: "PATHOLOGY_LAB" },
  { id: "ecg", name: "ECG", code: "SRV_ECG", station: "ECG" },
];
const defs = cat.map((t) => ({ id: t.id, name: t.name, code: t.code, words: testWordsFor(t) }));
const testsIn = (t: string) => testsInText(t, defs);
const ctx = { tests: cat.map((t) => ({ id: t.id, name: t.name })), words: DEFAULT_VALUE_WORDS, testsIn, today: new Date(Date.UTC(2026, 11, 3)) };

let fid = 0;
function sheet(name: string, rows: unknown[][], sheetName = "Sheet1"): RawSheet {
  return { fileId: `f${++fid}`, fileName: name, sheetName, hiddenSheet: false, rows: rows.map((cells, i) => ({ rowNo: i + 1, cells, hidden: false })).filter((r) => r.cells.some((c) => c !== "" && c != null)), blankRows: rows.filter((c) => !c.some((x) => x !== "" && x != null)).length, mergedCells: 0 };
}
/** Config from the header row: columns by header text → role. */
function cfg(s: RawSheet, kind: SheetConfig["kind"], roles: Record<string, ColumnConfig["role"] | [ColumnConfig["role"], string[]]>, extra: Partial<SheetConfig> = {}): SheetConfig {
  const headerIndex = extra.headerIndex ?? 0;
  const headers = s.rows[headerIndex].cells.map(String);
  return {
    key: `${s.fileId}|${s.sheetName}`, kind, campId: "camp1", headerIndex,
    columns: headers.map((h, index) => { const r = roles[h]; return Array.isArray(r) ? { index, header: h, role: r[0], testIds: r[1] } : { index, header: h, role: r ?? "keep" }; }),
    listTestIds: [], notInMaster: "full", constants: {}, ...extra,
  };
}

describe("values", () => {
  const namesX = (t: string) => testsIn(t).includes("xray");
  it("positive / negative / done / unknown", () => {
    expect(cellState("Y", DEFAULT_VALUE_WORDS, namesX)).toBe("REQUIRED");
    expect(cellState("X-RAY", DEFAULT_VALUE_WORDS, namesX)).toBe("REQUIRED");
    for (const v of ["N", "NO", "NOT REQUIRED", "NONE", "N/A", "NO X-RAY", "Not required."]) expect(cellState(v, DEFAULT_VALUE_WORDS, namesX)).toBe("NOT_REQUIRED");
    expect(cellState("DONE", DEFAULT_VALUE_WORDS, namesX)).toBe("COMPLETED");
    expect(cellState("maybe later", DEFAULT_VALUE_WORDS, namesX)).toBe("UNKNOWN");
    expect(cellState("", DEFAULT_VALUE_WORDS, namesX)).toBeNull();
  });
  it("combined cells: X-RAY+PFT, X-RAY+AUDIOMETRY, NO X-RAY, unknown part", () => {
    expect(combinedStates("X-RAY+PFT", DEFAULT_VALUE_WORDS, testsIn).states).toEqual({ xray: "REQUIRED", pft: "REQUIRED" });
    expect(combinedStates("X-RAY+AUDIOMETRY", DEFAULT_VALUE_WORDS, testsIn).states).toEqual({ xray: "REQUIRED", audio: "REQUIRED" });
    expect(combinedStates("AUDIOMETRY / NO X-RAY", DEFAULT_VALUE_WORDS, testsIn).states).toEqual({ audio: "REQUIRED", xray: "NOT_REQUIRED" });
    expect(combinedStates("S-ZINC + LEAD", DEFAULT_VALUE_WORDS, testsIn)).toEqual({ states: { zinc: "REQUIRED" }, unknownParts: ["LEAD"] });
  });
});

describe("codes are kept exactly", () => {
  it("leading zeros, punctuation, case, numbers", () => {
    expect(cleanCode(" 00125 ")).toBe("00125");
    expect(cleanCode("a-1")).toBe("A-1");
    expect(cleanCode(10001)).toBe("10001");
    expect(cleanCode("")).toBeNull();
  });
});

describe("reading", () => {
  it("finds the header after row 10 and skips repeated headers", () => {
    const rows: unknown[][] = [...Array.from({ length: 12 }, (_, i) => [`Report line ${i}`]), ["EmpCode", "EmpName", "Gender"], ["A1", "Aa One", "M"], ["EmpCode", "EmpName", "Gender"], ["A2", "Bb Two", "F"]];
    const s = sheet("late.xlsx", rows);
    const h = detectHeader(s.rows)!;
    expect(h.rowNo).toBe(13);
    expect(h.confidence).toBe("high");
    const t = tableFrom(s, h.index);
    expect(t.records.map((r) => r.rowNo)).toEqual([14, 16]);
    expect(t.repeatedHeaderRows).toEqual([15]);
  });
  it("suggestions: a list is a list by its contents and name, never by row count", () => {
    const big: unknown[][] = [["EmpCode", "FullName", "X-RAY"]];
    for (let i = 0; i < 450; i++) big.push([`S${i}`, `Name ${i}`, i < 5 ? "DONE" : ""]);
    const cols = big[0].map((h, i) => suggestColumn(String(h), big.slice(1).map((r) => r[i]), testsIn, (v) => /^(DONE|Y|YES|)$/i.test(String(v))));
    expect(cols[2]).toMatchObject({ role: "testStatus", testIds: ["xray"] });
    expect(suggestSheet({ fileName: "EMPLOYEES X-RAY LIST.xls", sheetName: "Sheet1", titleText: "", columns: cols, testsIn })).toMatchObject({ kind: "list", listTestIds: ["xray"] });
  });
});

describe("consolidation", () => {
  const master = () => sheet("CONTRACT MEDICAL.xls", [
    ["EmpCode", "EmpName", "DOB", "Gender", "ContractorName", "X-RAY", "AUDIOMETRY", "Serum Zinc Test"],
    ["AB101", "Ramesh Patel", 32874, "M", "Alpha", "X-RAY", "", ""],
    ["AB102", "Suresh Shah", 30000, "N", "Alpha", "", "AUDIOMETRY", "Serum Zinc Test"],
    ["AB102", "Suresh Shah", 30000, "N", "Alpha", "X-RAY", "", ""],
    ["00125", "Zero Lead", "", "F", "Beta", "NOT REQUIRED", "", ""],
    ["125", "Other Person", "", "M", "Beta", "", "", ""],
    ["", "No Code Man", "", "M", "Beta", "", "", ""],
    ["", "", "", "", "", "", "", ""],
    ["", "", "", "", "Gamma", "", "", ""],
  ]);
  const roles = { EmpCode: "empCode", EmpName: "fullName", DOB: "dob", Gender: "gender", ContractorName: "agency", "X-RAY": ["test", ["xray"]], AUDIOMETRY: ["test", ["audio"]], "Serum Zinc Test": ["test", ["zinc"]] } as const;

  it("master: duplicates combined (tests from both rows), 00125 ≠ 125, NOT REQUIRED not assigned, no-code kept, empty row rejected with reason", () => {
    const m = master();
    const r = consolidate([m], [cfg(m, "master", roles as never)], ctx);
    const by = (c: string | null) => r.employees.find((e) => e.code === c)!;
    expect(by("AB102").assigned.sort()).toEqual(["audio", "xray", "zinc"]);
    expect(by("AB102").notes.join()).toMatch(/Appears 2 times/);
    expect(by("00125")).toBeTruthy();
    expect(by("125")).toBeTruthy();
    expect(by("00125").assigned).toEqual([]);
    expect(r.employees.find((e) => e.name === "No Code Man")!.notes.join()).toMatch(/temporary code/);
    expect(r.sheets[0].rejected).toEqual([{ rowNo: 9, reason: "No employee code and no name in this row" }]);
    expect(r.totals.allRowsAccounted).toBe(true);
    expect(r.totals.employees).toBe(5);
    expect(by("AB101").age).toBe(36);
  });

  it("staff only on lists: same 71-style lists, DONE skips both tests, full check-up default, X-RAY list adds nothing new", () => {
    const m = master();
    const xp = sheet("EMPLOYEES X-RAY PFT LIST.xls", [["EmpCode", "FullName", "Age", "X-RAY+PFT"], [10001, "Staff One", 40, ""], [10002, "Staff Two", 50, "DONE"]]);
    const xr = sheet("EMPLOYEES X-RAY LIST.xls", [["EmpCode", "FullName", "Age", "X-RAY"], [10001, "Staff One", 40, ""], [10002, "Staff Two", 50, "DONE"]]);
    const r = consolidate([m, xp, xr], [
      cfg(m, "master", roles as never),
      cfg(xp, "list", { EmpCode: "empCode", FullName: "fullName", Age: "age", "X-RAY+PFT": ["testStatus", ["xray", "pft"]] }, { listTestIds: ["xray", "pft"] }),
      cfg(xr, "list", { EmpCode: "empCode", FullName: "fullName", Age: "age", "X-RAY": ["testStatus", ["xray"]] }, { listTestIds: ["xray"] }),
    ], ctx);
    const s1 = r.employees.find((e) => e.code === "10001")!, s2 = r.employees.find((e) => e.code === "10002")!;
    expect(s1.assigned.sort()).toEqual(["pft", "xray"]);
    expect(s1.regimen).toBe("full");
    expect(s1.inMaster).toBe(false);
    expect(s2.assigned).toEqual([]);
    expect(s2.notes.join()).toMatch(/already done/);
    expect(s1.gender).toBeNull();
    // X-ray: AB101 + AB102 (master) + Staff One = 3; Staff One is on two lists (1 duplicate); Staff Two DONE
    expect(r.services.find((x) => x.testId === "xray")).toMatchObject({ finalAssigned: 3, duplicateRequired: 1, completed: 1 });
    expect(r.totals.listOnly).toBe(2);
  });

  it("list with 'only listed tests'", () => {
    const xp = sheet("PFT LIST.xls", [["EmpCode", "FullName"], ["P1", "Pft Only"]]);
    const r = consolidate([xp], [cfg(xp, "list", { EmpCode: "empCode", FullName: "fullName" }, { listTestIds: ["pft"], notInMaster: "only" })], ctx);
    expect(r.employees[0]).toMatchObject({ regimen: "only", assigned: ["pft"] });
  });

  it("never merges different codes by name; same code with a different name blocks until confirmed", () => {
    const a = sheet("A.xlsx", [["EmpCode", "EmpName"], ["C100", "Ravi Shah"], ["C200", "Kiran Rao"]]);
    const b = sheet("B.xlsx", [["EmpCode", "EmpName"], ["9999", "Ravi Shah"], ["C200", "Mohan Lal"]]);
    const cs = [cfg(a, "master", { EmpCode: "empCode", EmpName: "fullName" }), cfg(b, "master", { EmpCode: "empCode", EmpName: "fullName" })];
    const r = consolidate([a, b], cs, ctx);
    expect(r.employees.filter((e) => e.name === "Ravi Shah")).toHaveLength(2);
    expect(r.issues.find((i) => i.kind === "same-code-different-names")).toMatchObject({ severity: "critical", blocking: true });
    expect(r.totals.blockingIssues).toBe(1);
    const ok = consolidate([a, b], cs, ctx, { sameCodeName: { C200: "Kiran Rao" } });
    expect(ok.totals.blockingIssues).toBe(0);
  });

  it("no-code row matching a coded name is only a suggestion until approved", () => {
    const a = sheet("A.xlsx", [["EmpCode", "EmpName"], ["C100", "Ravi Shah"]]);
    const b = sheet("XRAY.xlsx", [["EmpCode", "EmpName"], ["", "Ravi Shah"]]);
    const cs = [cfg(a, "master", { EmpCode: "empCode", EmpName: "fullName" }), cfg(b, "list", { EmpCode: "empCode", EmpName: "fullName" }, { listTestIds: ["xray"] })];
    const r = consolidate([a, b], cs, ctx);
    expect(r.employees).toHaveLength(2);
    expect(r.issues.some((i) => i.kind === "name-suggestion")).toBe(true);
    const ok = consolidate([a, b], cs, ctx, { mergeNoCode: { [`${b.fileId}|Sheet1#2`]: "C:C100" } });
    expect(ok.employees).toHaveLength(1);
    expect(ok.employees[0].assigned).toEqual(["xray"]);
  });

  it("conflicting instructions block; DONE wins over a list; master detail wins with a note; contractor difference flagged", () => {
    const m = sheet("M.xlsx", [["EmpCode", "EmpName", "Gender", "Contractor", "X-RAY"], ["E1", "Eee One", "M", "Alpha", "NO"]]);
    const l = sheet("XRAY.xlsx", [["EmpCode", "EmpName", "Gender", "Contractor"], ["E1", "Eee One", "F", "Beta"]]);
    const r = consolidate([m, l], [
      cfg(m, "master", { EmpCode: "empCode", EmpName: "fullName", Gender: "gender", Contractor: "agency", "X-RAY": ["test", ["xray"]] }),
      cfg(l, "list", { EmpCode: "empCode", EmpName: "fullName", Gender: "gender", Contractor: "agency" }, { listTestIds: ["xray"] }),
    ], ctx);
    const e = r.employees[0];
    expect(e.services.xray.final).toBe("CONFLICT");
    expect(r.totals.blockingIssues).toBe(1);
    expect(e.gender).toBe("MALE");
    expect(e.notes.join()).toMatch(/Gender differs/);
    expect(r.issues.some((i) => i.kind === "different-contractor")).toBe(true);
    const decided = consolidate([m, l], [
      cfg(m, "master", { EmpCode: "empCode", EmpName: "fullName", Gender: "gender", Contractor: "agency", "X-RAY": ["test", ["xray"]] }),
      cfg(l, "list", { EmpCode: "empCode", EmpName: "fullName", Gender: "gender", Contractor: "agency" }, { listTestIds: ["xray"] }),
    ], ctx, { serviceDecision: { "C:E1|xray": "REQUIRED" } });
    expect(decided.employees[0].assigned).toEqual(["xray"]);
  });

  it("unknown values are shown, never assigned; done / exclude / info sheets never create people", () => {
    const m = sheet("M.xlsx", [["EmpCode", "EmpName", "ECG"], ["E1", "One", "maybe"], ["E2", "Two", ""]]);
    const done = sheet("DONE.xlsx", [["EmpCode", "EmpName"], ["E2", "Two"], ["ZZ9", "Ghost"]]);
    const ex = sheet("EXCL.xlsx", [["EmpCode", "EmpName"], ["E1", "One"]]);
    const r = consolidate([m, done, ex], [
      cfg(m, "master", { EmpCode: "empCode", EmpName: "fullName", ECG: ["test", ["ecg"]] }),
      cfg(done, "done", { EmpCode: "empCode", EmpName: "fullName" }, { listTestIds: ["ecg"] }),
      cfg(ex, "exclude", { EmpCode: "empCode", EmpName: "fullName" }),
    ], ctx);
    expect(r.employees.find((e) => e.code === "E1")!.assigned).toEqual([]);
    expect(r.issues.some((i) => i.kind === "unknown-value")).toBe(true);
    expect(r.employees.find((e) => e.code === "E1")!.excluded).toMatch(/exclusion list/);
    expect(r.employees.find((e) => e.code === "E2")!.services.ecg.final).toBe("COMPLETED");
    expect(r.employees.some((e) => e.code === "ZZ9")).toBe(false);
    expect(r.sheets.find((s) => s.fileName === "DONE.xlsx")!.unmatched[0]).toMatchObject({ rowNo: 3 });
    expect(r.totals).toMatchObject({ employees: 1, excluded: 1, allRowsAccounted: true });
  });

  it("first + last name joined; constants per sheet; age column wins with a note when DOB differs", () => {
    const s = sheet("S.xlsx", [["Emp No", "First Name", "Last Name", "Age", "DOB"], ["7", "Asha", "Mehta", 30, "01-01-1980"]]);
    const r = consolidate([s], [cfg(s, "master", { "Emp No": "empCode", "First Name": "firstName", "Last Name": "lastName", Age: "age", DOB: "dob" }, { constants: { plant: "Atladara", employeeType: "Permanent" } })], ctx);
    const e = r.employees[0];
    expect(e.name).toBe("Asha Mehta");
    expect(e.fields.plant).toBe("Atladara");
    expect(e.age).toBe(30);
    expect(e.notes.join()).toMatch(/Age 30 and date of birth \(age 46\) differ/);
  });

  it("large file: 5,000 people, all rows accounted", () => {
    const rows: unknown[][] = [["EmpCode", "EmpName", "X-RAY"]];
    for (let i = 0; i < 5000; i++) rows.push([`L${String(i).padStart(5, "0")}`, `Person ${String.fromCharCode(65 + (i % 26))}${String.fromCharCode(65 + Math.floor(i / 26) % 26)} ${String.fromCharCode(65 + Math.floor(i / 676) % 26)}`, i % 3 ? "" : "Y"]);
    const s = sheet("BIG.xlsx", rows);
    const t0 = Date.now();
    const r = consolidate([s], [cfg(s, "master", { EmpCode: "empCode", EmpName: "fullName", "X-RAY": ["test", ["xray"]] })], ctx);
    expect(r.totals.employees).toBe(5000);
    expect(r.services[0].finalAssigned).toBe(1667);
    expect(r.totals.allRowsAccounted).toBe(true);
    expect(Date.now() - t0).toBeLessThan(2000);
  });
});

describe("owner clarification 03-12-2026 (Atladara pattern, synthetic data)", () => {
  it("contract: full check-up + marked tests, X-ray also means PFT; permanent: only X-ray + PFT, DONE = X-ray done, PFT still due", () => {
    const c = sheet("CONTRACT MEDICAL.xls", [["EmpCode", "EmpName", "X-RAY", "AUDIOMETRY"], ["AB1", "Con One", "X-RAY", ""], ["AB2", "Con Two", "", "AUDIOMETRY"], ["AB3", "Con Three", "", ""]]);
    const p = sheet("EMPLOYEES X-RAY+PFT LIST.xls", [["EmpCode", "FullName", "X-RAY+PFT"], [10001, "Perm One", ""], [10002, "Perm Two", "DONE"]]);
    const r = consolidate([c, p], [
      cfg(c, "master", { EmpCode: "empCode", EmpName: "fullName", "X-RAY": ["test", ["xray"]], AUDIOMETRY: ["test", ["audio"]] }, { alsoAdd: { xray: ["pft"] }, constants: { employeeType: "Contract" } }),
      cfg(p, "list", { EmpCode: "empCode", FullName: "fullName", "X-RAY+PFT": ["testStatus", ["xray"]] }, { listTestIds: ["xray", "pft"], notInMaster: "only", constants: { employeeType: "Permanent" } }),
    ], ctx);
    const e = (code: string) => r.employees.find((x) => x.code === code)!;
    expect(e("AB1")).toMatchObject({ regimen: "full", assigned: ["xray", "pft"] });
    expect(e("AB1").notes.join()).toMatch(/added by the rule/);
    expect(e("AB2").assigned).toEqual(["audio"]);
    expect(e("AB3")).toMatchObject({ regimen: "full", assigned: [] });
    expect(e("10001")).toMatchObject({ regimen: "only", assigned: ["xray", "pft"] });
    expect(e("10002")).toMatchObject({ regimen: "only", assigned: ["pft"] });
    expect(e("10002").services.xray.final).toBe("COMPLETED");
    expect(e("10001").fields.employeeType).toBe("Permanent");
    expect(r.services.find((s) => s.testId === "pft")!.finalAssigned).toBe(3);
  });
});

describe("review workbook", () => {
  it("formula cells are made plain text; import-ready sheet uses test codes; totals add up", async () => {
    const { reviewWorkbook, safeCell } = await import("@/lib/converter/export");
    expect(safeCell("=HYPERLINK(\"x\")")).toBe("'=HYPERLINK(\"x\")");
    expect(safeCell("+91 98765")).toBe("'+91 98765");
    expect(safeCell("-5")).toBe("-5");
    expect(safeCell(42)).toBe(42);
    const m = sheet("M.xlsx", [["EmpCode", "EmpName", "X-RAY"], ["A1", "=cmd|' /C calc'!A0", "Y"], ["A2", "Two", ""]]);
    const r = consolidate([m], [cfg(m, "master", { EmpCode: "empCode", EmpName: "fullName", "X-RAY": ["test", ["xray"]] })], ctx);
    const wb = reviewWorkbook(r, cat.map((t) => ({ id: t.id, name: t.name, code: t.code })), [{ id: "camp1", name: "Camp One" }]);
    const ready = wb.find((s) => s.name === "Import ready")!;
    expect(ready.rows[1][1]).toBe("'=cmd|' /C calc'!A0");
    expect(ready.rows[1][9]).toBe("SRV_XRAY");
    expect(ready.rows[1][17]).toBe("Camp One");
    const sum = wb.find((s) => s.name === "Summary")!;
    expect(sum.rows.find((x) => x[0] === "TOTAL")).toEqual(["TOTAL", 2, 2, 1]);
  });
});
