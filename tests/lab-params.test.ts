import { describe, expect, it } from "vitest";
import {
  STANDARD_LAB_PARAMETERS,
  STANDARD_LAB_TESTS,
  abnormalKeysOf,
  isParamAbnormal,
  mergeLibrary,
  rangeLabel,
  resolveFieldKey,
  urineSummary,
  withTypedParameterNames,
} from "@/lib/lab-params";
import { parseLabTextWithAliases } from "@/lib/lab-reader";

const lib = STANDARD_LAB_PARAMETERS;
const P = (k: string) => lib.find((p) => p.canonicalKey === k)!;

describe("standard lab library", () => {
  it("every test only uses parameters that exist in the library (no placeholders)", () => {
    const keys = new Set(lib.map((p) => p.canonicalKey));
    for (const t of STANDARD_LAB_TESTS) for (const f of t.fields) expect(keys.has(f), `${t.code}: ${f}`).toBe(true);
    expect(STANDARD_LAB_TESTS.find((t) => t.code === "SRV_CBC")!.fields).toEqual(["hb", "rbcCount", "wbc", "platelets"]); // short CBC
    expect(STANDARD_LAB_TESTS.find((t) => t.code === "SRV_LIPID")!.fields).toContain("hdl");
  });

  it("old value names map to the library (earlier results still display)", () => {
    const keys = new Set(lib.map((p) => p.canonicalKey));
    expect(resolveFieldKey("hemoglobin", keys)).toBe("hb");
    expect(resolveFieldKey("wbc_count", keys)).toBe("wbc");
    expect(resolveFieldKey("fasting_glucose_mg_dl", keys)).toBe("fbs");
    expect(resolveFieldKey("rbcCount", keys)).toBe("rbcCount");
    expect(resolveFieldKey("Hb", keys)).toBe("hb");
  });

  it("database edits override the standard defaults", () => {
    const merged = mergeLibrary([{ canonicalKey: "hb", displayLabel: "Hb", normalMin: "12.5", aliases: [] }]);
    expect(merged.find((p) => p.canonicalKey === "hb")!.normalMin).toBe("12.5");
    expect(merged.find((p) => p.canonicalKey === "hb")!.aliases.length).toBeGreaterThan(0); // keeps standard names
    expect(merged.length).toBe(lib.length);
  });
});

describe("abnormal values", () => {
  it("uses male / female ranges", () => {
    expect(isParamAbnormal("12.5", P("hb"), "MALE")).toBe(true);
    expect(isParamAbnormal("12.5", P("hb"), "FEMALE")).toBe(false);
    expect(isParamAbnormal("12.5", P("hb"), null)).toBe(false); // unknown gender: no false alarm
    expect(isParamAbnormal("11.0", P("hb"), null)).toBe(true); // low for everyone
    expect(rangeLabel(P("hb"), "FEMALE")).toBe("12.0 – 15.0 g/dL");
  });

  it("handles counts printed in thousands or lakhs", () => {
    expect(isParamAbnormal("7.5", P("wbc"), "MALE")).toBe(false); // 7,500
    expect(isParamAbnormal("7500", P("wbc"), "MALE")).toBe(false);
    expect(isParamAbnormal("13,200", P("wbc"), "MALE")).toBe(true);
    expect(isParamAbnormal("2.5", P("platelets"), "MALE")).toBe(false); // 2.5 lakh
    expect(isParamAbnormal("90", P("platelets"), "MALE")).toBe(true); // 90,000
  });

  it("handles words, '<' values, urine ranges and one-sided ranges", () => {
    expect(isParamAbnormal("Negative", P("widal"))).toBe(false);
    expect(isParamAbnormal("1:160", P("widal"))).toBe(true);
    expect(isParamAbnormal("Nil", P("urineSugar"))).toBe(false);
    expect(isParamAbnormal("++", P("urineSugar"))).toBe(true);
    expect(isParamAbnormal("2-4", P("urinePusCells"))).toBe(false);
    expect(isParamAbnormal("8-10", P("urinePusCells"))).toBe(true);
    expect(isParamAbnormal("Plenty", P("urinePusCells"))).toBe(true);
    expect(isParamAbnormal("Occasional", P("urinePusCells"))).toBe(false);
    expect(isParamAbnormal("35", P("hdl"), "MALE")).toBe(true);
    expect(isParamAbnormal("45", P("hdl"), "FEMALE")).toBe(true);
    expect(isParamAbnormal("45", P("hdl"), "MALE")).toBe(false);
    expect(isParamAbnormal("<5", P("sgpt"))).toBe(false);
    expect(isParamAbnormal("", P("hb"))).toBe(false); // empty is never abnormal
  });

  it("lists the abnormal keys for a result", () => {
    expect(abnormalKeysOf({ hb: "11", rbs: "120", sgpt: "75" }, lib, "MALE").sort()).toEqual(["hb", "sgpt"]);
  });
});

describe("urine summary", () => {
  it("prints Normal when every item is normal, otherwise only the abnormal items", () => {
    expect(urineSummary({ urineColour: "Pale yellow", urineSugar: "Nil", urinePusCells: "1-2" }, lib)).toBe("Normal");
    expect(urineSummary({ urineColour: "Pale yellow", urineAlbumin: "+", urinePusCells: "8-10" }, lib)).toBe("Albumin / Protein +, Pus Cells 8-10 /hpf");
    expect(urineSummary({ hb: "14" }, lib)).toBeNull();
  });
});

describe("reading values from report text", () => {
  it("never puts the HbA1c value into Hb, and matches names as whole words", () => {
    const text = ["HbA1c (Glycosylated Haemoglobin)  5.9  %", "Haemoglobin  14.1  g/dL  13.0 - 17.0"].join("\n");
    const r = parseLabTextWithAliases(text, lib);
    expect(r.hba1c).toBe("5.9");
    expect(r.hb).toBe("14.1");
  });

  it("finds urine items only in the urine section (blood 'Glucose' is not urine sugar)", () => {
    const text = [
      "Glucose, Fasting  96  mg/dL",
      "URINE ROUTINE EXAMINATION",
      "Colour  Pale Yellow",
      "Glucose  Nil",
      "Pus Cells  2-4  /hpf",
      "Blood  Negative",
    ].join("\n");
    const r = parseLabTextWithAliases(text, lib);
    expect(r.fbs).toBe("96");
    expect(r.urineSugar).toBe("Nil");
    expect(r.urineColour).toBe("Pale Yellow");
    expect(r.urinePusCells).toBe("2-4");
    expect(r.urineBlood).toBe("Negative");
  });

  it("reads counts with commas and values on the next line", () => {
    const text = "Total Leucocyte Count (TLC)\n7,800\ncells/cumm\nPlatelet Count  2.45  lakh/cumm";
    const r = parseLabTextWithAliases(text, lib);
    expect(r.wbc).toBe("7,800");
    expect(r.platelets).toBe("2.45");
  });

  it("reads blood group in common layouts", () => {
    expect(parseLabTextWithAliases("Blood Group  B +ve", lib).bloodGroup).toBe("B +ve");
    expect(parseLabTextWithAliases("ABO Group : O\nRh Type : Positive", lib).bloodGroup).toBe("O +ve");
  });

  // Bugs found on a real partner-lab report (30-11-2026), re-typed here with fake values.
  it("takes values only from result rows, never from explanation paragraphs or headings", () => {
    const text = [
      "DEPARTMENT OF BIOCHEMISTRY HBA1C",
      "Test Name  Value  Unit  Bio. Ref Interval",
      "Hba1c (Glycosylated Hemoglobin)  6.80  %  4.2 - 5.7",
      "changes. A significant increase in RBC MCV may be an important indicator of vitamin B12 deficiency.",
      "Vitamin D, 25-Hydroxy  21.3  ng/mL",
      "Red Blood Cell Count (RBC)  4.51  10^6/ul  3.80-4.80",
    ].join("\n");
    const r = parseLabTextWithAliases(text, lib);
    expect(r.hba1c).toBe("6.80");
    expect(r.rbcCount).toBe("4.51");
  });

  it("reads 'Platelet Count(PLT)  344' and skips words like 'Calculated' before the number", () => {
    const text = ["Platelet Count(PLT)  344  10^3/ul  150-410", "Method: Impedance", "MPV  8.2  fL", "LDL Cholesterol Calculated  83.20  mg/dl"].join("\n");
    const r = parseLabTextWithAliases(text, lib);
    expect(r.platelets).toBe("344");
    expect(r.ldl).toBe("83.20");
  });

  it("reads 'Serum HDL Cholesterol' and never takes the Non-HDL value", () => {
    const text = ["Serum HDL Cholesterol  34.0  mg/dl  40 - 60", "Non-HDL Cholesterol  117.0  mg/dl"].join("\n");
    expect(parseLabTextWithAliases(text, lib).hdl).toBe("34.0");
    const text2 = ["HDL / LDL Cholesterol Ratio  0.41  Ratio", "Non-HDL Cholesterol  117.0  mg/dl"].join("\n");
    expect(parseLabTextWithAliases(text2, lib).hdl).toBeUndefined();
  });

  it("reads blood group with Rh in the layouts labs print", () => {
    const bg = (t: string) => parseLabTextWithAliases(t, lib).bloodGroup;
    expect(bg("Blood Group (ABO & Rh typing)  B Positive")).toBe("B +ve");
    expect(bg('Blood Group  "O"  Rh Positive')).toBe("O +ve");
    expect(bg("BLOOD GROUP  AB-VE")).toBe("AB -ve");
    expect(bg("ABO Group  A\nRh (D) Type  Negative")).toBe("A -ve");
    expect(bg("Blood Grouping  O\nRh Factor : Positive")).toBe("O +ve");
    expect(bg("Blood Group  B+")).toBe("B +ve");
  });

  // Dr Lal PathLabs layouts (sample reports, 30-11-2026), fake values.
  it("Lal PathLabs: specimen printed after the test name", () => {
    expect(parseLabTextWithAliases("ALT (SGPT), SERUM  35  U/L  10.00 - 49.00", lib).sgpt).toBe("35");
    expect(parseLabTextWithAliases("GLUCOSE, RANDOM (R), PLASMA  70.00  mg/dL  70.00 - 140.00", lib).rbs).toBe("70.00");
    expect(parseLabTextWithAliases("ZINC, SERUM / PLASMA  2.30  ug/dL  75.00 - 291.00", lib).zinc).toBe("2.30");
    const cre = ["CREATININE, SERUM", "(Compensated Jaffe's reaction, IDMS traceable)", "Creatinine  1.60  mg/dL  0.55 - 1.02", "GFR Estimated  45.33  mL/min/1.73m2  <90"].join("\n");
    expect(parseLabTextWithAliases(cre, lib).creatinine).toBe("1.60");
  });

  it("interim report ('Result/s to follow'): the normal-range column is never taken as a result", () => {
    const text = ["Test Name  Results  Units  Bio. Ref. Interval", "Colour  Pale yellow", "(Visual Examination)", "Specific Gravity  1.001 - 1.030", "pH  5.0 - 8.0", "Proteins  Negative", "Pus Cells  0-5 WBC / hpf", "Result/s to follow:", "URINE EXAMINATION, ROUTINE; URINE, R/E"].join("\n");
    const r = parseLabTextWithAliases(text, lib);
    expect(r.urineSg).toBeUndefined();
    expect(r.urinePh).toBeUndefined();
    expect(r.urineColour).toBeUndefined();
    expect(r.urinePusCells).toBeUndefined();
  });

  it("a next-line value is never another test's row", () => {
    const text = ["URINE ROUTINE", "pH", "(Double Indicator)", "Proteins  Negative"].join("\n");
    expect(parseLabTextWithAliases(text, lib).urinePh).toBeUndefined();
  });

  it("Widal heading with antigen sub-rows", () => {
    const same = ["WIDAL Test (Slide Method)", "Salmonella Typhi-O Antigen  No Agglutination  Titre  <1:80", "Method: Slide agglutination method", "Salmonella Typhi-H Antigen  No Agglutination  Titre  <1:80"].join("\n");
    expect(parseLabTextWithAliases(same, lib).widal).toBe("No Agglutination");
    const mixed = ["WIDAL Test", "Salmonella Typhi-O Antigen  No Agglutination", "Salmonella Typhi-H Antigen  Agglutination 1:160"].join("\n");
    expect(parseLabTextWithAliases(mixed, lib).widal).toBe("Typhi-H: Agglutination 1:160");
  });

  it("leaves a parameter empty when the report does not contain it", () => {
    expect(parseLabTextWithAliases("Haemoglobin  13.2", lib).sgpt).toBeUndefined();
  });
});

describe("new lab test parameters keep the typed name", () => {
  it("adds unknown parameters with the name as typed and leaves known ones alone", () => {
    const lib = mergeLibrary([]);
    const out = withTypedParameterNames(lib, [{ fields: ["Vitamin D", "Hb", "Blood Group", "  "] }, null, { fields: "x" }]);
    const vit = out.find((p) => p.canonicalKey === "vitaminD");
    expect(vit?.displayLabel).toBe("Vitamin D");
    expect(vit?.aliases).toEqual(["Vitamin D"]);
    expect(out.length).toBe(lib.length + 1);
    expect(isParamAbnormal("10", vit, "MALE")).toBe(false);
  });
});

describe("printed units for short counts", () => {
  it("prints lakh / thousand when counts are typed short", async () => {
    const { displayUnit } = await import("@/lib/lab-params");
    expect(displayUnit("platelets", "2.6", "cells/cumm")).toBe("lakh/cumm");
    expect(displayUnit("platelets", "260000", "cells/cumm")).toBe("cells/cumm");
    expect(displayUnit("wbc", "7.2", "cells/cumm")).toBe("thousand/cumm");
    expect(displayUnit("wbc", "7200", "cells/cumm")).toBe("cells/cumm");
    expect(displayUnit("hb", "14.1", "g/dL")).toBe("g/dL");
  });
});
