// src/lib/excel-layout.ts
// Client Excel layout, edited by Super Admin (Lists & Content). Defaults = the owner's sample layout.
// Pure (DB-free). Storage: system_settings["excel.layout.v1"].

export const EXCEL_LAYOUT_KEY = "excel.layout.v1";

export const EXCEL_SHEETS = [
  { id: "summary", name: "Summary" },
  { id: "fitness", name: "Fitness_Categorized" },
  { id: "master", name: "Master_All_Data" },
  { id: "lab", name: "Lab_Reports" },
  { id: "doctor", name: "Doctor_Examination" },
] as const;
export type SheetId = (typeof EXCEL_SHEETS)[number]["id"];

/**
 * Master sheet columns in the default order. Group = band heading in row 2.
 * Ids starting with "@" are package-driven groups that expand to several columns.
 */
export const MASTER_COLUMNS = [
  { id: "srNo", group: "EMPLOYEE IDENTITY", label: "Sr No" },
  { id: "uhid", group: "EMPLOYEE IDENTITY", label: "UHID" },
  { id: "empCode", group: "EMPLOYEE IDENTITY", label: "Emp Code" },
  { id: "name", group: "EMPLOYEE IDENTITY", label: "Employee Name" },
  { id: "age", group: "EMPLOYEE IDENTITY", label: "Age" },
  { id: "sex", group: "EMPLOYEE IDENTITY", label: "Sex" },
  { id: "phone", group: "EMPLOYEE IDENTITY", label: "Contact No" },
  { id: "fitnessStatus", group: "FITNESS & REMARKS", label: "Fitness Status" },
  { id: "conclusion", group: "FITNESS & REMARKS", label: "Doctor Conclusion" },
  { id: "remarks", group: "FITNESS & REMARKS", label: "Diagnostic Remarks" },
  { id: "stVitals", group: "STATION STATUS", label: "Vitals" },
  { id: "stExam", group: "STATION STATUS", label: "Doctor Exam" },
  { id: "stBlood", group: "STATION STATUS", label: "Blood Sample" },
  { id: "stUrine", group: "STATION STATUS", label: "Urine Sample" },
  { id: "stLab", group: "STATION STATUS", label: "Lab Report" },
  { id: "@diagStatus", group: "STATION STATUS", label: "Diagnostic tests status (X-Ray, ECG, PFT, Audio, added desks)" },
  { id: "height", group: "VITALS", label: "Height (cm)" },
  { id: "weight", group: "VITALS", label: "Weight (kg)" },
  { id: "bmi", group: "VITALS", label: "BMI" },
  { id: "pulse", group: "VITALS", label: "Heart Rate" },
  { id: "bp", group: "VITALS", label: "BP" },
  { id: "spo2", group: "VITALS", label: "SpO2 (%)" },
  { id: "pastHistory", group: "DOCTOR EXAMINATION", label: "Past History" },
  { id: "comorbidities", group: "DOCTOR EXAMINATION", label: "Comorbidities" },
  { id: "eyeR", group: "DOCTOR EXAMINATION", label: "Eye (R)" },
  { id: "eyeL", group: "DOCTOR EXAMINATION", label: "Eye (L)" },
  { id: "colour", group: "DOCTOR EXAMINATION", label: "Color Blindness" },
  { id: "ent", group: "DOCTOR EXAMINATION", label: "ENT" },
  { id: "oral", group: "DOCTOR EXAMINATION", label: "Oral" },
  { id: "headNeck", group: "DOCTOR EXAMINATION", label: "Head & Neck" },
  { id: "lungs", group: "DOCTOR EXAMINATION", label: "Lungs / Chest" },
  { id: "cvs", group: "DOCTOR EXAMINATION", label: "Cardiovascular" },
  { id: "skin", group: "DOCTOR EXAMINATION", label: "Skin / Varicose" },
  { id: "bloodGroup", group: "LAB REPORT VALUES", label: "Blood Group" },
  { id: "@labValues", group: "LAB REPORT VALUES", label: "Lab values (from the package)" },
  { id: "@deskResults", group: "OTHER DESKS", label: "Added desks – results" },
] as const;
export type MasterColumnId = (typeof MASTER_COLUMNS)[number]["id"];

export interface ExcelLayout {
  sheets: { id: SheetId; on: boolean; name: string }[];
  master: { id: MasterColumnId; on: boolean; label: string }[];
}

export const DEFAULT_EXCEL_LAYOUT: ExcelLayout = {
  sheets: EXCEL_SHEETS.map((s) => ({ id: s.id, on: true, name: s.name })),
  master: MASTER_COLUMNS.map((c) => ({ id: c.id, on: true, label: c.label })),
};

const clean = (v: unknown, max: number) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max);
// Excel tab names: max 31 chars, none of : \ / ? * [ ]
const cleanSheetName = (v: unknown) => clean(v, 31).replace(/[:\\/?*[\]]/g, "");

export function normalizeExcelLayout(stored: unknown): ExcelLayout {
  const s = (stored && typeof stored === "object" ? stored : {}) as { sheets?: unknown; master?: unknown };
  const inSheets = Array.isArray(s.sheets) ? (s.sheets as Record<string, unknown>[]) : [];
  const usedNames = new Set<string>();
  const sheets = EXCEL_SHEETS.map((def) => {
    const r = inSheets.find((x) => x?.id === def.id);
    let name = cleanSheetName(r?.name) || def.name;
    if (usedNames.has(name.toLowerCase())) name = def.name;
    usedNames.add(name.toLowerCase());
    return { id: def.id, on: r?.on === undefined ? true : Boolean(r.on), name };
  });
  if (!sheets.some((x) => x.on)) sheets[0].on = true; // at least one sheet

  const inMaster = Array.isArray(s.master) ? (s.master as Record<string, unknown>[]) : [];
  const known = new Map<string, (typeof MASTER_COLUMNS)[number]>(MASTER_COLUMNS.map((c) => [c.id, c]));
  const master: ExcelLayout["master"] = [];
  for (const r of inMaster) {
    const def = known.get(String(r?.id));
    if (!def || master.some((m) => m.id === def.id)) continue;
    master.push({ id: def.id, on: r.on === undefined ? true : Boolean(r.on), label: def.id.startsWith("@") ? def.label : clean(r.label, 40) || def.label });
  }
  // Columns added in later versions (or missing): insert at their default position.
  MASTER_COLUMNS.forEach((def, i) => {
    if (master.some((m) => m.id === def.id)) return;
    // Right after its default left-hand neighbour, else just before its right-hand neighbour.
    const prev = MASTER_COLUMNS.slice(0, i).reverse().find((p) => master.some((m) => m.id === p.id));
    const next = MASTER_COLUMNS.slice(i + 1).find((n) => master.some((m) => m.id === n.id));
    const at = prev ? master.findIndex((m) => m.id === prev.id) + 1 : next ? master.findIndex((m) => m.id === next.id) : master.length;
    master.splice(at, 0, { id: def.id, on: true, label: def.label });
  });
  if (!master.some((m) => m.on && m.id === "name")) master.find((m) => m.id === "name")!.on = true; // the name always shows
  return { sheets, master };
}

export function groupOf(id: string): string {
  return MASTER_COLUMNS.find((c) => c.id === id)?.group ?? "";
}

/** Short "what changed" list for the change history. */
export function excelLayoutDiff(a: ExcelLayout, b: ExcelLayout): string[] {
  const out: string[] = [];
  for (const s of b.sheets) {
    const o = a.sheets.find((x) => x.id === s.id)!;
    if (o.on !== s.on) out.push(`Sheet ${o.name}: ${s.on ? "on" : "off"}`);
    if (o.name !== s.name) out.push(`Sheet renamed: "${o.name}" → "${s.name}"`);
  }
  for (const c of b.master) {
    const o = a.master.find((x) => x.id === c.id)!;
    if (o.on !== c.on) out.push(`Column ${o.label}: ${c.on ? "shown" : "hidden"}`);
    if (o.label !== c.label) out.push(`Column renamed: "${o.label}" → "${c.label}"`);
  }
  if (a.master.map((x) => x.id).join() !== b.master.map((x) => x.id).join()) out.push("Column order changed");
  return out;
}
