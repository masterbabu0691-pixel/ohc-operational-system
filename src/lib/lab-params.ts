// src/lib/lab-params.ts
// Standard lab parameter library (Phase 3B, owner decisions 25-11-2026):
//  - common ADULT reference ranges, male / female where they differ — to be CHECKED BY A DOCTOR
//    once and editable by Super Admin (stored in lab_parameter_aliases; these are the defaults);
//  - only parameters of tests in the patient's package (or tests added as "Extra") are entered;
//  - urine routine prints "Normal" when every item is normal, otherwise only abnormal items.
// Used by the lab desk, the server (validation + abnormal flags) and migration 0008.

export type LabGroup = "Blood Test" | "Urine Test";

export interface LabParameter {
  canonicalKey: string;
  displayLabel: string;
  unit?: string | null;
  group?: string | null;
  /** Range for men, or for everyone when no female range is given. */
  normalMin?: string | null;
  normalMax?: string | null;
  normalMinFemale?: string | null;
  normalMaxFemale?: string | null;
  /** Comma-separated normal words (e.g. "Nil,Negative,Absent"). */
  normalText?: string | null;
  /** Ways labs print this parameter's name. */
  aliases: string[];
  sortOrder?: number | null;
  /** Set when a doctor has checked this parameter's range. */
  reviewedByName?: string | null;
  reviewedAt?: Date | string | null;
}

const P = (
  canonicalKey: string,
  displayLabel: string,
  group: LabGroup,
  unit: string,
  range: { min?: string; max?: string; minF?: string; maxF?: string; text?: string },
  aliases: string[]
): LabParameter => ({
  canonicalKey,
  displayLabel,
  group,
  unit,
  normalMin: range.min ?? null,
  normalMax: range.max ?? null,
  normalMinFemale: range.minF ?? null,
  normalMaxFemale: range.maxF ?? null,
  normalText: range.text ?? null,
  aliases,
});

const NIL = "Nil,Negative,Absent,Not detected,None";

export const STANDARD_LAB_PARAMETERS: LabParameter[] = [
  // --- Short CBC
  P("hb", "Haemoglobin (Hb)", "Blood Test", "g/dL", { min: "13.0", max: "17.0", minF: "12.0", maxF: "15.0" }, ["HAEMOGLOBIN (HB)", "HEMOGLOBIN (HB)", "HAEMOGLOBIN", "HEMOGLOBIN", "HB"]),
  P("rbcCount", "RBC Count", "Blood Test", "million/cumm", { min: "4.5", max: "5.5", minF: "3.8", maxF: "4.8" }, ["TOTAL RBC COUNT", "RBC COUNT", "RED BLOOD CELL COUNT", "R.B.C. COUNT", "RBC"]),
  P("wbc", "Total WBC (TLC)", "Blood Test", "cells/cumm", { min: "4000", max: "11000" }, ["TOTAL LEUCOCYTE COUNT (TLC)", "TOTAL LEUKOCYTE COUNT", "TOTAL LEUCOCYTE COUNT", "TOTAL WBC COUNT", "WBC COUNT", "WHITE BLOOD CELL", "TLC", "WBC"]),
  P("platelets", "Platelet Count", "Blood Test", "cells/cumm", { min: "150000", max: "410000" }, ["PLATELET COUNT (PLT)", "PLATELET COUNT", "PLATELETS", "PLATELET", "PLT"]),
  P("esr", "ESR", "Blood Test", "mm/hr", { min: "0", max: "15", minF: "0", maxF: "20" }, ["ERYTHROCYTE SEDIMENTATION RATE", "E.S.R.", "ESR"]),
  // --- Sugar
  P("fbs", "Fasting Blood Sugar", "Blood Test", "mg/dL", { min: "70", max: "100" }, ["GLUCOSE, FASTING", "FASTING BLOOD SUGAR", "FASTING BLOOD GLUCOSE", "BLOOD SUGAR FASTING", "GLUCOSE FASTING", "FBS"]),
  P("rbs", "Random Blood Sugar", "Blood Test", "mg/dL", { min: "70", max: "140" }, ["RANDOM BLOOD SUGAR", "BLOOD GLUCOSE RANDOM", "GLUCOSE, RANDOM", "GLUCOSE RANDOM", "RBS"]),
  P("ppbs", "Post-Prandial Blood Sugar", "Blood Test", "mg/dL", { min: "70", max: "140" }, ["POST PRANDIAL BLOOD SUGAR", "GLUCOSE, POST PRANDIAL", "BLOOD SUGAR PP", "PPBS"]),
  P("hba1c", "HbA1c", "Blood Test", "%", { min: "4.0", max: "5.6" }, ["HBA1C (GLYCOSYLATED HAEMOGLOBIN)", "HBA1C (GLYCOSYLATED HEMOGLOBIN)", "GLYCOSYLATED HAEMOGLOBIN", "GLYCOSYLATED HEMOGLOBIN", "HBA1C"]),
  // --- Liver / kidney
  P("sgpt", "SGPT (ALT)", "Blood Test", "U/L", { min: "0", max: "40" }, ["SGPT; ALANINE AMINOTRANSFERASE (ALT)", "ALANINE AMINOTRANSFERASE (ALT/SGPT)", "ALANINE AMINOTRANSFERASE", "ALT (SGPT) SERUM", "ALT (SGPT)", "SGPT (ALT)", "SGPT", "ALT"]),
  P("sgot", "SGOT (AST)", "Blood Test", "U/L", { min: "0", max: "40" }, ["ASPARTATE AMINOTRANSFERASE (AST/SGOT)", "ASPARTATE AMINOTRANSFERASE", "AST (SGOT) SERUM", "AST (SGOT)", "SGOT (AST)", "SGOT", "AST"]),
  P("creatinine", "Serum Creatinine", "Blood Test", "mg/dL", { min: "0.7", max: "1.3", minF: "0.6", maxF: "1.1" }, ["SERUM CREATININE", "CREATININE, SERUM", "S. CREATININE", "S.CREATININE", "CREATININE"]),
  P("urea", "Blood Urea", "Blood Test", "mg/dL", { min: "15", max: "40" }, ["BLOOD UREA", "SERUM UREA", "UREA"]),
  P("uricAcid", "Serum Uric Acid", "Blood Test", "mg/dL", { min: "3.5", max: "7.2", minF: "2.6", maxF: "6.0" }, ["SERUM URIC ACID", "URIC ACID"]),
  // --- Lipid profile
  P("totalCholesterol", "Total Cholesterol", "Blood Test", "mg/dL", { max: "200" }, ["TOTAL CHOLESTEROL", "CHOLESTEROL, TOTAL", "SERUM CHOLESTEROL", "CHOLESTEROL"]),
  P("triglycerides", "Triglycerides", "Blood Test", "mg/dL", { max: "150" }, ["SERUM TRIGLYCERIDES", "TRIGLYCERIDES", "TRIGLYCERIDE", "TGL"]),
  P("hdl", "HDL Cholesterol", "Blood Test", "mg/dL", { min: "40", minF: "50" }, ["HDL CHOLESTEROL", "CHOLESTEROL, HDL", "HDL-C", "HDL"]),
  P("ldl", "LDL Cholesterol", "Blood Test", "mg/dL", { max: "100" }, ["LDL CHOLESTEROL", "CHOLESTEROL, LDL", "LDL-C", "LDL"]),
  P("vldl", "VLDL Cholesterol", "Blood Test", "mg/dL", { max: "30" }, ["VLDL CHOLESTEROL", "CHOLESTEROL, VLDL", "VLDL"]),
  P("tcHdlRatio", "Total Cholesterol / HDL Ratio", "Blood Test", "", { max: "5.0" }, ["TOTAL CHOLESTEROL/HDL RATIO", "TC/HDL RATIO", "CHOL/HDL RATIO", "TC/HDL"]),
  // --- Serology
  P("zinc", "Zinc (Serum)", "Blood Test", "µg/dL", { min: "75", max: "291" }, ["ZINC, SERUM / PLASMA", "ZINC, SERUM", "SERUM ZINC", "S. ZINC", "ZINC"]),
  P("widal", "Widal Test", "Blood Test", "", { text: "Negative,Non reactive,Non-reactive" }, ["WIDAL PROFILE", "WIDAL TEST", "WIDAL"]),
  // --- Urine routine & microscopy
  P("urineColour", "Urine Colour", "Urine Test", "", { text: "Pale yellow,Yellow,Straw,Light yellow" }, ["COLOUR", "COLOR"]),
  P("urineAppearance", "Urine Appearance", "Urine Test", "", { text: "Clear" }, ["APPEARANCE", "TRANSPARENCY", "CLARITY"]),
  P("urinePh", "Urine pH", "Urine Test", "", { min: "4.6", max: "8.0" }, ["REACTION (PH)", "PH"]),
  P("urineSg", "Specific Gravity", "Urine Test", "", { min: "1.005", max: "1.030" }, ["SPECIFIC GRAVITY", "SP. GRAVITY", "SP.GRAVITY"]),
  P("urineAlbumin", "Urine Albumin / Protein", "Urine Test", "", { text: NIL }, ["ALBUMIN", "PROTEINS", "PROTEIN"]),
  P("urineSugar", "Urine Sugar", "Urine Test", "", { text: NIL }, ["SUGAR", "GLUCOSE"]),
  P("urineKetones", "Ketone Bodies", "Urine Test", "", { text: NIL }, ["KETONE BODIES", "KETONES", "ACETONE"]),
  P("urineBilirubin", "Urine Bilirubin", "Urine Test", "", { text: NIL }, ["BILE PIGMENTS", "BILIRUBIN"]),
  P("urineBlood", "Urine Blood", "Urine Test", "", { text: NIL }, ["OCCULT BLOOD", "BLOOD"]),
  P("urinePusCells", "Pus Cells", "Urine Test", "/hpf", { min: "0", max: "5", text: "Nil,Occasional,Absent,None" }, ["PUS CELLS", "PUS CELL", "WBC/HPF", "LEUCOCYTES"]),
  P("urineRbc", "Urine RBCs", "Urine Test", "/hpf", { min: "0", max: "2", text: "Nil,Occasional,Absent,None" }, ["RED BLOOD CELLS", "RBCS", "RBC/HPF", "R.B.C."]),
  P("urineEpithelial", "Epithelial Cells", "Urine Test", "/hpf", { min: "0", max: "5", text: "Nil,Occasional,Few,Absent,None" }, ["EPITHELIAL CELLS", "EPITHELIAL CELL", "EPI CELLS"]),
  P("urineCasts", "Casts", "Urine Test", "", { text: NIL }, ["CASTS", "CAST"]),
  P("urineCrystals", "Crystals", "Urine Test", "", { text: NIL }, ["CRYSTALS", "CRYSTAL"]),
  P("urineBacteria", "Bacteria", "Urine Test", "", { text: NIL }, ["BACTERIA"]),
].map((p, i) => ({ ...p, sortOrder: i + 1 }));

const URINE_KEYS = STANDARD_LAB_PARAMETERS.filter((p) => p.group === "Urine Test").map((p) => p.canonicalKey);

/** Standard lab tests and the parameters each contains (short CBC per owner decision). */
export const STANDARD_LAB_TESTS: { code: string; name: string; subCategory: LabGroup; fields: string[] }[] = [
  { code: "SRV_CBC", name: "Complete Blood Count (CBC)", subCategory: "Blood Test", fields: ["hb", "rbcCount", "wbc", "platelets"] },
  { code: "SRV_ESR", name: "ESR", subCategory: "Blood Test", fields: ["esr"] },
  { code: "SRV_BS", name: "Fasting Blood Sugar", subCategory: "Blood Test", fields: ["fbs"] },
  { code: "SRV_RBS", name: "Random Blood Sugar", subCategory: "Blood Test", fields: ["rbs"] },
  { code: "SRV_PPBS", name: "Post-Prandial Blood Sugar", subCategory: "Blood Test", fields: ["ppbs"] },
  { code: "SRV_HBA1C", name: "HbA1c", subCategory: "Blood Test", fields: ["hba1c"] },
  { code: "SRV_LIPID", name: "Lipid Profile", subCategory: "Blood Test", fields: ["totalCholesterol", "triglycerides", "hdl", "ldl", "vldl", "tcHdlRatio"] },
  { code: "SRV_SGPT", name: "SGPT (ALT)", subCategory: "Blood Test", fields: ["sgpt"] },
  { code: "SRV_SGOT", name: "SGOT (AST)", subCategory: "Blood Test", fields: ["sgot"] },
  { code: "SRV_CREATININE", name: "Serum Creatinine", subCategory: "Blood Test", fields: ["creatinine"] },
  { code: "SRV_UREA", name: "Blood Urea", subCategory: "Blood Test", fields: ["urea"] },
  { code: "SRV_URIC_ACID", name: "Serum Uric Acid", subCategory: "Blood Test", fields: ["uricAcid"] },
  { code: "SRV_ZINC", name: "Zinc (Serum)", subCategory: "Blood Test", fields: ["zinc"] },
  { code: "SRV_WIDAL", name: "Widal Test", subCategory: "Blood Test", fields: ["widal"] },
  { code: "SRV_URINE_RM", name: "Urine Routine & Microscopy", subCategory: "Urine Test", fields: URINE_KEYS },
];

/** Old value names that mean the same parameter (kept so earlier results still display). */
export const LEGACY_KEY_ALIASES: Record<string, string> = {
  hemoglobin: "hb",
  wbcCount: "wbc",
  plateletCount: "platelets",
  fastingGlucoseMgDl: "fbs",
};

export function toCamelKey(label: string) {
  return label
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+(.)/g, (_, chr) => chr.toUpperCase())
    .replace(/[^a-zA-Z0-9]/g, "");
}

/** The parameter key for a test's field: an exact library key, a known old name, or the label in camelCase. */
export function resolveFieldKey(field: string, knownKeys: Set<string>): string {
  const f = String(field || "").trim();
  if (knownKeys.has(f)) return f;
  const camel = toCamelKey(f);
  if (knownKeys.has(camel)) return camel;
  if (LEGACY_KEY_ALIASES[camel]) return LEGACY_KEY_ALIASES[camel];
  return camel;
}

/** Library rows from the database override the standard defaults key by key. */
export function mergeLibrary(dbRows: LabParameter[]): LabParameter[] {
  const byKey = new Map<string, LabParameter>(STANDARD_LAB_PARAMETERS.map((p) => [p.canonicalKey, p]));
  for (const r of dbRows) {
    const base = byKey.get(r.canonicalKey);
    // Only values actually set in the database override the defaults (empty = keep standard).
    const set = Object.fromEntries(Object.entries(r).filter(([, v]) => v !== null && v !== undefined && v !== ""));
    byKey.set(r.canonicalKey, {
      ...(base ?? { canonicalKey: r.canonicalKey, displayLabel: r.canonicalKey, aliases: [] }),
      ...set,
      // 08-12-2026: the built-in spellings are kept next to the ones set in the database (a short custom list made
      // the reader miss "Proteins", "R.B.C." … on real lab reports).
      aliases: Array.from(new Set([...(r.aliases ?? []), ...(base?.aliases ?? [])])),
    } as LabParameter);
  }
  return Array.from(byKey.values()).sort((a, b) => (a.sortOrder ?? 999) - (b.sortOrder ?? 999) || a.displayLabel.localeCompare(b.displayLabel));
}

// Counts often printed in thousands ("7.5" = 7,500) or lakhs ("2.5" lakh platelets).
const COUNT_KEYS = new Set(["wbc", "platelets"]);

/**
 * Unit to print next to a value. Counts are often typed short (Platelets "2.6" = 2.6 lakh,
 * WBC "7.2" = 7,200): print "lakh/cumm" / "thousand/cumm" then, never "2.6 cells/cumm".
 */
export function displayUnit(key: string, value: string, unit: string | null | undefined): string {
  if (COUNT_KEYS.has(key)) {
    const n = parseFloat(String(value).replace(/,/g, ""));
    if (Number.isFinite(n)) {
      if (key === "platelets" && n < 10) return "lakh/cumm";
      if (n < 1000) return "thousand/cumm";
    }
  }
  return unit ?? "";
}

function numberOf(raw: string, key: string): number | null {
  const s = raw.replace(/,/g, "").replace(/^[<>≤≥=\s]+/, "");
  const range = s.match(/^(\d+(?:\.\d+)?)\s*-\s*(\d+(?:\.\d+)?)/); // "2-4" (urine microscopy) -> upper value
  let n = range ? parseFloat(range[2]) : parseFloat(s);
  if (Number.isNaN(n)) return null;
  if (COUNT_KEYS.has(key)) {
    if (key === "platelets" && n < 10) n *= 100000; // lakhs
    else if (n < 1000) n *= 1000; // thousands
  }
  return n;
}

/** Range shown next to the box, e.g. "13.0 – 17.0 g/dL". */
export function rangeLabel(p: LabParameter, gender?: string | null): string {
  const female = String(gender || "").toUpperCase().startsWith("F");
  const min = female && p.normalMinFemale ? p.normalMinFemale : p.normalMin;
  const max = female && p.normalMaxFemale ? p.normalMaxFemale : p.normalMax;
  const unit = p.unit ? ` ${p.unit}` : "";
  if (min && max) return `${min} – ${max}${unit}`;
  if (max) return `up to ${max}${unit}`;
  if (min) return `${min} or more${unit}`;
  if (p.normalText) return p.normalText.split(",")[0].trim();
  return "";
}

/**
 * True when a value is outside the normal range for this person.
 * Unknown gender: flagged only when outside BOTH the male and female ranges (no false alarms).
 */
export function isParamAbnormal(value: string | null | undefined, p: LabParameter | undefined, gender?: string | null): boolean {
  const v = String(value ?? "").trim();
  if (!v || !p) return false;
  const words = (p.normalText || "").split(",").map((w) => w.trim().toLowerCase()).filter(Boolean);
  if (words.includes(v.toLowerCase())) return false;

  const hasRange = Boolean(p.normalMin || p.normalMax || p.normalMinFemale || p.normalMaxFemale);
  const n = numberOf(v, p.canonicalKey);
  if (n === null) return hasRange || words.length > 0; // a word that is not a normal word
  if (!hasRange) return words.length > 0; // a number where only words are normal (e.g. Widal titre)

  const g = String(gender || "").toUpperCase();
  const outside = (minS?: string | null, maxS?: string | null) => {
    const min = minS ? parseFloat(minS) : null;
    const max = maxS ? parseFloat(maxS) : null;
    return (min !== null && n < min) || (max !== null && n > max);
  };
  const male = outside(p.normalMin, p.normalMax);
  const female = outside(p.normalMinFemale ?? p.normalMin, p.normalMaxFemale ?? p.normalMax);
  if (g.startsWith("M")) return male;
  if (g.startsWith("F")) return female;
  return male && female;
}

/** Keys whose values are abnormal for this person. */
export function abnormalKeysOf(values: Record<string, string>, library: LabParameter[], gender?: string | null): string[] {
  const byKey = new Map(library.map((p) => [p.canonicalKey, p]));
  return Object.entries(values)
    .filter(([k, v]) => isParamAbnormal(v, byKey.get(k), gender))
    .map(([k]) => k);
}

export const isUrineKey = (key: string) => URINE_KEYS.includes(key);

/**
 * Urine routine line for summaries / health card: "Normal" when every recorded item is normal,
 * otherwise only the abnormal items. Null when no urine values were recorded.
 */
export function urineSummary(values: Record<string, string>, library: LabParameter[], gender?: string | null): string | null {
  const byKey = new Map(library.map((p) => [p.canonicalKey, p]));
  const recorded = Object.entries(values).filter(([k, v]) => isUrineKey(k) && String(v ?? "").trim());
  if (recorded.length === 0) return null;
  const abnormal = recorded.filter(([k, v]) => isParamAbnormal(v, byKey.get(k), gender));
  if (abnormal.length === 0) return "Normal";
  return abnormal
    .map(([k, v]) => {
      const p = byKey.get(k);
      const label = (p?.displayLabel || k).replace(/^Urine /, "");
      return `${label} ${v}${p?.unit ? " " + p.unit : ""}`;
    })
    .join(", ");
}

/** Short names for the health card (Band 2). */
export const CARD_LABELS: Record<string, string> = {
  hb: "Hb", rbcCount: "RBC", wbc: "WBC", platelets: "Plt", esr: "ESR",
  fbs: "FBS", rbs: "RBS", ppbs: "PPBS", hba1c: "HbA1c",
  sgpt: "SGPT", sgot: "SGOT", creatinine: "Creat", urea: "Urea", uricAcid: "Uric Acid",
  totalCholesterol: "T.Chol", triglycerides: "TG", hdl: "HDL", ldl: "LDL", vldl: "VLDL", tcHdlRatio: "TC/HDL",
  widal: "Widal",
};

/**
 * A parameter typed on a new lab test (e.g. "Vitamin D") that has no library entry yet is
 * shown with the name as typed, not the internal key ("vitaminD"). Its unit and normal range
 * can be added later in the test catalogue; until then it has no range.
 */
export function withTypedParameterNames(library: LabParameter[], schemaDefinitions: unknown[]): LabParameter[] {
  const known = new Set(library.map((p) => p.canonicalKey));
  const extra: LabParameter[] = [];
  for (const def of schemaDefinitions) {
    const fields = (def as { fields?: unknown })?.fields;
    if (!Array.isArray(fields)) continue;
    for (const raw of fields) {
      const typed = String(raw ?? "").trim();
      if (!typed) continue;
      const key = resolveFieldKey(typed, known);
      if (!key || key === "bloodGroup" || known.has(key)) continue;
      known.add(key);
      extra.push({ canonicalKey: key, displayLabel: typed, aliases: [typed] } as LabParameter);
    }
  }
  return extra.length ? [...library, ...extra] : library;
}
