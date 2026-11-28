import { describe, expect, it } from "vitest";
import { DEFAULT_EXCEL_LAYOUT, MASTER_COLUMNS, excelLayoutDiff, normalizeExcelLayout } from "@/lib/excel-layout";

describe("client Excel layout", () => {
  it("defaults to the owner's sample layout", () => {
    const l = normalizeExcelLayout(null);
    expect(l).toEqual(DEFAULT_EXCEL_LAYOUT);
    expect(l.sheets.map((s) => s.name)).toEqual(["Summary", "Fitness_Categorized", "Master_All_Data", "Lab_Reports", "Doctor_Examination"]);
    expect(l.master.map((c) => c.id)).toEqual(MASTER_COLUMNS.map((c) => c.id));
  });

  it("keeps a saved order, adds missing columns at their default place, drops unknown ones", () => {
    const l = normalizeExcelLayout({ master: [{ id: "name", label: "Name of Employee" }, { id: "uhid" }, { id: "bogus" }, { id: "name" }] });
    expect(l.master[0]).toEqual({ id: "name", on: true, label: "Name of Employee" });
    expect(l.master.findIndex((c) => c.id === "uhid")).toBeGreaterThan(0);
    expect(l.master.find((c) => c.id === "srNo")).toBeTruthy();
    expect(l.master.some((c) => (c.id as string) === "bogus")).toBe(false);
    expect(l.master.length).toBe(MASTER_COLUMNS.length);
  });

  it("never hides the employee name or every sheet; cleans tab names; group labels fixed", () => {
    const l = normalizeExcelLayout({
      sheets: [{ id: "summary", on: false, name: "Bad/Name*[x]" }, { id: "fitness", on: false }, { id: "master", on: false }, { id: "lab", on: false }, { id: "doctor", on: false }],
      master: [{ id: "name", on: false }, { id: "@labValues", label: "renamed" }],
    });
    expect(l.sheets[0]).toEqual({ id: "summary", on: true, name: "BadNamex" });
    expect(l.master.find((c) => c.id === "name")!.on).toBe(true);
    expect(l.master.find((c) => c.id === "@labValues")!.label).toBe("Lab values (from the package)");
  });

  it("lists what changed for the history", () => {
    const b = normalizeExcelLayout({ ...DEFAULT_EXCEL_LAYOUT, master: DEFAULT_EXCEL_LAYOUT.master.map((c) => (c.id === "phone" ? { ...c, on: false } : c)) });
    expect(excelLayoutDiff(DEFAULT_EXCEL_LAYOUT, b)).toEqual(["Column Contact No: hidden"]);
  });
});
