// src/lib/converter/export.ts
// CONVERTER v2 – the review / record workbook (optional; the import goes straight into the camp).
// Pure: returns sheets as arrays of rows. Cells that would run as formulas in Excel (= + - @ at the start)
// are made plain text (formula-injection protection). Dates are written as DD-MM-YYYY text.
import type { Employee, Issue, Result } from "./engine";

export type SheetRows = { name: string; rows: (string | number)[][] };
export type ExportTest = { id: string; name: string; code: string };
export type ExportCamp = { id: string; name: string };

/** Excel would run "=…", "+…", "-…", "@…" (and tab/CR) as a formula: prefix with an apostrophe. */
export function safeCell(v: unknown): string | number {
  if (typeof v === "number") return v;
  const s = String(v ?? "");
  return /^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s) ? `'${s}` : s;
}
const dmy = (iso: string | null) => (iso ? iso.split("-").reverse().join("-") : "");
const STATE_WORD: Record<string, string> = { REQUIRED: "Y", COMPLETED: "DONE", NOT_REQUIRED: "NO", UNKNOWN: "?", CONFLICT: "CONFLICT" };

export function reviewWorkbook(result: Result, tests: ExportTest[], camps: ExportCamp[], decisionsLog: string[] = []): SheetRows[] {
  const campName = (id: string | null) => camps.find((c) => c.id === id)?.name ?? "";
  const used = tests.filter((t) => result.employees.some((e) => e.services[t.id]));
  const live = result.employees.filter((e) => !e.excluded);
  const testsCell = (e: Employee) => e.assigned.map((id) => tests.find((t) => t.id === id)?.code ?? id).join(", ");
  const regimen = (e: Employee) => (e.regimen === "full" ? "Regular check-up + listed tests" : "Only listed tests");

  const importReady: SheetRows = {
    name: "Import ready",
    rows: [
      ["Emp Code", "Full Name", "Age", "Gender", "Department", "Designation", "Agency", "Phone", "Blood Group", "Tests", "Validity (months)", "DOB", "DOJ", "Employee Type", "Shift", "Plant / Location", "Check-up", "Camp", "Check note"],
      ...live.map((e) => [
        e.code ?? "(temporary code at import)", e.name, e.age ?? "", e.gender ?? "", e.fields.department ?? "", e.fields.designation ?? "", e.fields.agency ?? "",
        e.fields.phone ?? "", e.bloodGroup ?? "", testsCell(e), e.fields.validity ?? "", dmy(e.dob), dmy(e.doj), e.fields.employeeType ?? "",
        e.fields.shift ?? "", e.fields.plant ?? "", regimen(e), campName(e.campId), e.notes.join("; "),
      ].map(safeCell)),
    ],
  };
  const matrix: SheetRows = {
    name: "Test matrix",
    rows: [
      ["Emp Code", "Full Name", "Employee Type", "Check-up", ...used.map((t) => t.name), "Sources"],
      ...result.employees.map((e) => [
        e.code ?? "", e.name, e.fields.employeeType ?? "", e.excluded ? "EXCLUDED" : regimen(e),
        ...used.map((t) => (e.services[t.id] ? STATE_WORD[e.services[t.id].final] : "")),
        e.sources.map((s) => `${s.fileName} r${s.rowNo}`).join("; "),
      ].map(safeCell)),
    ],
  };
  const types = Array.from(new Set(live.map((e) => e.fields.employeeType || "(not set)")));
  const summary: SheetRows = {
    name: "Summary",
    rows: [
      ["Group", "People", "Regular check-up", ...used.map((t) => t.name)],
      ...types.map((ty) => {
        const g = live.filter((e) => (e.fields.employeeType || "(not set)") === ty);
        return [ty, g.length, g.filter((e) => e.regimen === "full").length, ...used.map((t) => g.filter((e) => e.assigned.includes(t.id)).length)];
      }),
      ["TOTAL", live.length, live.filter((e) => e.regimen === "full").length, ...used.map((t) => live.filter((e) => e.assigned.includes(t.id)).length)],
      [],
      ["Test", "Listed in files", "Same person listed again", "Already done (DONE)", "Not required", "Not understood", "Conflicts", "Final – to do"],
      ...result.services.map((s) => [s.name, s.sourceRequired, s.duplicateRequired, s.completed, s.notRequired, s.unknown, s.conflicts, s.finalAssigned]),
      [],
      ["Camp", "People"],
      ...Array.from(new Set(live.map((e) => e.campId))).map((c) => [campName(c) || "(no camp chosen)", live.filter((e) => e.campId === c).length]),
    ].map((r) => r.map(safeCell)),
  };
  const sevOrder = { critical: 0, high: 1, medium: 2, low: 3 } as const;
  const issues: SheetRows = {
    name: "Issues",
    rows: [
      ["Severity", "Blocks import", "Type", "Message", "Where"],
      ...[...result.issues].sort((a: Issue, b: Issue) => sevOrder[a.severity] - sevOrder[b.severity]).map((i) => [i.severity.toUpperCase(), i.blocking ? "YES" : "", i.kind, i.message, i.refs.map((r) => `${r.fileName} r${r.rowNo}`).join("; ")].map(safeCell)),
    ],
  };
  const recon: SheetRows = {
    name: "Source files",
    rows: [
      ["File", "Sheet", "Kind", "Data rows", "Used", "Rejected", "Not matched", "Repeated headers", "Title rows", "Blank rows", "Hidden rows"],
      ...result.sheets.map((s) => [s.fileName, s.sheetName, s.kind, s.dataRows, s.used, s.rejected.length, s.unmatched.length, s.repeatedHeaderRows.length, s.titleRows, s.blankRows, s.hiddenRows].map(safeCell)),
      [],
      ["File", "Row", "Not used because"],
      ...result.sheets.flatMap((s) => [...s.rejected, ...s.unmatched].map((x) => [s.fileName, x.rowNo, x.reason].map(safeCell))),
      [],
      ["Total data rows", result.totals.sourceRows],
      ["Every row accounted for", result.totals.allRowsAccounted ? "YES" : "NO – check"],
    ],
  };
  const history: SheetRows = { name: "Decisions", rows: [["Decision taken on the review screen"], ...(decisionsLog.length ? decisionsLog : ["(none)"]).map((d) => [safeCell(d)])] };
  return [importReady, matrix, summary, issues, recon, history];
}
