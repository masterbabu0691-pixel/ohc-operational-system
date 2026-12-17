// src/lib/desks.ts
// Desks added by Super Admin from settings, without code (owner decisions 27-11-2026).
// Pure (DB-free): types, cleaning/validation of the settings, and checking a desk's entered values.
// Storage: system_settings["desks.config.v1"] (see lib/desk-store.ts).
//
// A desk:
//  - is its own desk, or a TAB inside an existing desk (parent);
//  - is done PRE camp (preparation / paperwork), DURING camp, or POST camp (never "ESCAPED");
//  - may allow attaching a report / photo, and has its own fields (text, number, Yes/No, pick-list);
//  - is worked by existing staff (chosen roles) or by a NEW role (e.g. "Dental Technician" =
//    DESK_STAFF login pinned to this one desk);
//  - gets one matching test (service) so it can be ticked in client packages.

export const DESKS_CONFIG_KEY = "desks.config.v1";

export const DESK_TIMINGS = ["PRE", "DURING", "POST"] as const;
export type DeskTiming = (typeof DESK_TIMINGS)[number];
export const DESK_TIMING_LABELS: Record<DeskTiming, string> = {
  PRE: "Pre camp – preparation / paperwork",
  DURING: "During camp",
  POST: "Post camp",
};

export const DESK_FIELD_TYPES = ["text", "number", "yesno", "select", "upload"] as const;
export type DeskFieldType = (typeof DESK_FIELD_TYPES)[number];
export const DESK_FIELD_TYPE_LABELS: Record<DeskFieldType, string> = {
  text: "Text",
  number: "Number",
  yesno: "Yes / No",
  select: "Pick-list",
  upload: "Photo / file upload",
};
/** 04-12-2026: how a desk (or an upload field) takes files. */
export const DESK_UPLOAD_MODES = ["none", "any", "photo"] as const;
export type DeskUploadMode = (typeof DESK_UPLOAD_MODES)[number];
export const DESK_UPLOAD_MODE_LABELS: Record<DeskUploadMode, string> = {
  none: "No upload",
  any: "File or photo (PDF / picture / camera)",
  photo: "Camera photo only",
};

/** Existing roles Super Admin may put on a new desk ("existing staff"). */
export const DESK_OPERATOR_ROLE_CHOICES = [
  { role: "NURSE", label: "Nurse" },
  { role: "DIAGNOSTIC_TECHNICIAN", label: "Diagnostic technician" },
  { role: "PHLEBOTOMIST", label: "Phlebotomist" },
  { role: "LAB_TECHNICIAN", label: "Lab technician" },
  { role: "RECEPTIONIST", label: "Receptionist" },
  { role: "FIELD_DOCTOR", label: "Field doctor" },
] as const;
export type DeskOperatorRole = (typeof DESK_OPERATOR_ROLE_CHOICES)[number]["role"];
const OPERATOR_ROLES = new Set<string>(DESK_OPERATOR_ROLE_CHOICES.map((c) => c.role));

/** Existing desks a new desk can sit inside as a tab. */
export const DESK_PARENT_CHOICES = [
  { station: "VITALS_ANTHROPOMETRY", label: "Reception (height / weight)" },
  { station: "NURSING_STATION", label: "Nurse Station" },
  { station: "VISION_SCREENING", label: "Vision" },
  { station: "PHLEBOTOMY", label: "Phlebotomy" },
  { station: "CHEST_XRAY", label: "X-Ray Desk" },
  { station: "ECG", label: "ECG Desk" },
  { station: "SPIROMETRY_PFT", label: "PFT Desk" },
  { station: "AUDIOMETRY", label: "Audiometry Desk" },
  { station: "FIELD_DOCTOR_EXAM", label: "Field Doctor" },
] as const;
const PARENTS = new Set<string>(DESK_PARENT_CHOICES.map((c) => c.station));

export interface DeskField {
  key: string;
  label: string;
  type: DeskFieldType;
  /** Pick-list choices. */
  options?: string[];
  /** Number fields. */
  unit?: string;
  normalMin?: number | null;
  normalMax?: number | null;
  /** Yes/No and pick-list: answers that mean "abnormal" (e.g. "Yes" for "Caries present"). */
  abnormalValues?: string[];
  required?: boolean;
  /** Upload fields: "any" = file or photo, "photo" = camera only. The value is the uploaded file ids. */
  uploadMode?: "any" | "photo";
}

export interface CustomDesk {
  code: `DESK_${string}`;
  name: string;
  parent: string | null;
  timing: DeskTiming;
  /** = reportMode !== "none" (kept for older code and stored desks). */
  allowReport: boolean;
  /** 04-12-2026: the desk's own report upload – none / file or photo / camera photo only. */
  reportMode: DeskUploadMode;
  /** The report must be attached (now, or "attach later"). */
  reportRequired: boolean;
  fields: DeskField[];
  staffMode: "EXISTING" | "NEW_ROLE";
  operatorRoles: DeskOperatorRole[];
  /** Shown name of the new role (staffMode NEW_ROLE), e.g. "Dental Technician". */
  roleLabel: string;
  active: boolean;
  /** The matching test (service) code, e.g. SRV_DESK_DENTAL. */
  serviceCode: string;
  /** Owner 09-12-2026: tests this desk takes over from another desk (service codes, e.g. SRV_PFR from PFT). */
  takesOver?: string[];
}

export interface DesksConfig {
  desks: CustomDesk[];
}

export function isCustomStation(station: string | null | undefined): station is `DESK_${string}` {
  return typeof station === "string" && /^DESK_[A-Z0-9_]{1,40}$/.test(station);
}

const clean = (v: unknown, max = 120) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max);

/** "Dental Check-up" -> DESK_DENTAL_CHECK_UP (unique against the existing codes). */
export function deskCodeFromName(name: string, existing: readonly string[]): `DESK_${string}` {
  const base =
    clean(name)
      .toUpperCase()
      .replace(/[^A-Z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 30) || "NEW";
  let code = `DESK_${base}` as `DESK_${string}`;
  for (let i = 2; existing.includes(code); i++) code = `DESK_${base}_${i}` as `DESK_${string}`;
  return code;
}

function fieldKeyFromLabel(label: string, used: Set<string>): string {
  const words = clean(label).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().split(" ").filter(Boolean);
  let key = words.map((w, i) => (i === 0 ? w : w[0].toUpperCase() + w.slice(1))).join("").slice(0, 40) || "field";
  if (/^[0-9]/.test(key)) key = `f${key}`;
  const base = key;
  for (let i = 2; used.has(key); i++) key = `${base}${i}`;
  used.add(key);
  return key;
}

function cleanNumber(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function cleanField(raw: unknown, used: Set<string>): DeskField | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const label = clean(r.label, 80);
  if (!label) return null;
  const type = (DESK_FIELD_TYPES as readonly string[]).includes(String(r.type)) ? (r.type as DeskFieldType) : "text";
  // Keep an existing key (old results stay readable after a label change).
  const wanted = typeof r.key === "string" && /^[a-zA-Z][a-zA-Z0-9]{0,39}$/.test(r.key) && !used.has(r.key) ? r.key : null;
  const key = wanted ?? fieldKeyFromLabel(label, used);
  if (wanted) used.add(wanted);
  const field: DeskField = { key, label, type, required: Boolean(r.required) };
  if (type === "select") {
    const options = Array.isArray(r.options) ? Array.from(new Set(r.options.map((o) => clean(o, 60)).filter(Boolean))).slice(0, 30) : [];
    field.options = options;
  }
  if (type === "number") {
    field.unit = clean(r.unit, 20);
    field.normalMin = cleanNumber(r.normalMin);
    field.normalMax = cleanNumber(r.normalMax);
  }
  if (type === "upload") field.uploadMode = r.uploadMode === "photo" ? "photo" : "any";
  if (type === "yesno" || type === "select") {
    const allowed = type === "yesno" ? ["Yes", "No"] : field.options ?? [];
    field.abnormalValues = Array.isArray(r.abnormalValues)
      ? Array.from(new Set(r.abnormalValues.map((o) => clean(o, 60)))).filter((o) => allowed.includes(o))
      : [];
  }
  return field;
}

/** Problems with a desk as entered (empty list = OK). */
export function deskProblems(d: CustomDesk): string[] {
  const out: string[] = [];
  if (!d.name) out.push("Enter the desk name.");
  if (d.staffMode === "NEW_ROLE" && !d.roleLabel) out.push("Enter the name of the new role (e.g. Dental Technician).");
  if (d.staffMode === "EXISTING" && d.operatorRoles.length === 0) out.push("Choose which staff work at this desk.");
  if (!d.allowReport && d.fields.length === 0) out.push("Allow a report upload or add at least one field.");
  if (d.reportRequired && !d.allowReport) out.push("A required report needs an upload choice (file or photo / camera photo).");
  for (const f of d.fields) {
    if (f.type === "select" && (f.options?.length ?? 0) < 2) out.push(`"${f.label}": a pick-list needs at least 2 choices.`);
    if (f.type === "number" && f.normalMin != null && f.normalMax != null && f.normalMin > f.normalMax)
      out.push(`"${f.label}": the normal minimum is above the maximum.`);
  }
  if (d.timing === "PRE" && d.fields.length === 0 && !d.allowReport) out.push("A pre-camp desk needs a field or an upload.");
  return out;
}

/** Cleans one desk from untrusted input. `existingCodes` are the other desks' codes. */
export function cleanDesk(raw: unknown, existingCodes: readonly string[]): CustomDesk {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const name = clean(r.name, 60);
  const code = isCustomStation(String(r.code)) && !existingCodes.includes(String(r.code))
    ? (String(r.code) as `DESK_${string}`)
    : deskCodeFromName(name, existingCodes);
  const used = new Set<string>();
  const fields = (Array.isArray(r.fields) ? r.fields : []).map((f) => cleanField(f, used)).filter((f): f is DeskField => Boolean(f)).slice(0, 40);
  const staffMode = r.staffMode === "NEW_ROLE" ? "NEW_ROLE" : "EXISTING";
  const operatorRoles = (Array.isArray(r.operatorRoles) ? r.operatorRoles : [])
    .map(String)
    .filter((x): x is DeskOperatorRole => OPERATOR_ROLES.has(x));
  return {
    code,
    name,
    parent: typeof r.parent === "string" && PARENTS.has(r.parent) ? r.parent : null,
    timing: (DESK_TIMINGS as readonly string[]).includes(String(r.timing)) ? (r.timing as DeskTiming) : "DURING",
    ...(() => {
      // older desks only had allowReport (true = file or photo)
      const mode: DeskUploadMode = (DESK_UPLOAD_MODES as readonly string[]).includes(String(r.reportMode))
        ? (r.reportMode as DeskUploadMode)
        : r.allowReport === undefined || Boolean(r.allowReport) ? "any" : "none";
      return { reportMode: mode, allowReport: mode !== "none", reportRequired: mode !== "none" && Boolean(r.reportRequired) };
    })(),
    fields,
    staffMode,
    operatorRoles: staffMode === "EXISTING" ? Array.from(new Set(operatorRoles)) : [],
    roleLabel: staffMode === "NEW_ROLE" ? clean(r.roleLabel, 60) : "",
    active: r.active === undefined ? true : Boolean(r.active),
    serviceCode: `SRV_${code}`,
    takesOver: Array.from(new Set((Array.isArray(r.takesOver) ? r.takesOver : []).map((x) => String(x).toUpperCase().trim()).filter((x) => /^SRV_[A-Z0-9_]{1,60}$/.test(x) && x !== `SRV_${code}`))).slice(0, 5),
  };
}

export function normalizeDesksConfig(stored: unknown): DesksConfig {
  const list = stored && typeof stored === "object" && Array.isArray((stored as DesksConfig).desks) ? (stored as DesksConfig).desks : [];
  const desks: CustomDesk[] = [];
  for (const raw of list) {
    const code = (raw as { code?: unknown })?.code;
    if (!isCustomStation(String(code))) continue;
    if (desks.some((d) => d.code === code)) continue;
    const d = cleanDesk(raw, desks.map((x) => x.code));
    if (d.code !== code) continue; // never re-code a stored desk
    desks.push(d);
  }
  return { desks };
}

export function findDesk(config: DesksConfig, station: string | null | undefined): CustomDesk | undefined {
  return config.desks.find((d) => d.code === station);
}

/** Checks a desk's entered values: drops unknown keys, checks types, and lists abnormal answers. */
export function evaluateDeskValues(
  desk: CustomDesk,
  input: Record<string, unknown> | undefined
): { values: Record<string, string>; abnormalKeys: string[]; problems: string[] } {
  const values: Record<string, string> = {};
  const abnormalKeys: string[] = [];
  const problems: string[] = [];
  for (const f of desk.fields) {
    const raw = clean(input?.[f.key], 500);
    if (!raw) {
      if (f.required) problems.push(f.type === "upload" ? `"${f.label}": attach the ${f.uploadMode === "photo" ? "photo" : "file or photo"}.` : `"${f.label}" is required.`);
      continue;
    }
    if (f.type === "number") {
      const n = Number(raw.replace(/,/g, ""));
      if (!Number.isFinite(n)) {
        problems.push(`"${f.label}" must be a number.`);
        continue;
      }
      values[f.key] = String(n);
      if ((f.normalMin != null && n < f.normalMin) || (f.normalMax != null && n > f.normalMax)) abnormalKeys.push(f.key);
    } else if (f.type === "yesno") {
      const v = /^y(es)?$/i.test(raw) ? "Yes" : /^no?$/i.test(raw) ? "No" : null;
      if (!v) {
        problems.push(`"${f.label}": choose Yes or No.`);
        continue;
      }
      values[f.key] = v;
      if (f.abnormalValues?.includes(v)) abnormalKeys.push(f.key);
    } else if (f.type === "upload") {
      // uploaded file ids, comma separated (linked to the result when saved)
      const ids = raw.split(",").map((x) => x.trim()).filter((x) => /^[A-Za-z0-9_-]{4,80}$/.test(x));
      if (!ids.length) {
        if (f.required) problems.push(`"${f.label}": attach the ${f.uploadMode === "photo" ? "photo" : "file or photo"}.`);
        continue;
      }
      values[f.key] = ids.join(",");
    } else if (f.type === "select") {
      const v = (f.options ?? []).find((o) => o.toLowerCase() === raw.toLowerCase());
      if (!v) {
        problems.push(`"${f.label}": choose one of the listed options.`);
        continue;
      }
      values[f.key] = v;
      if (f.abnormalValues?.includes(v)) abnormalKeys.push(f.key);
    } else {
      values[f.key] = raw;
    }
  }
  return { values, abnormalKeys, problems };
}

/** Normal range text for a number field, e.g. "60 – 100 bpm". */
export function deskFieldRange(f: DeskField): string {
  if (f.type !== "number" || (f.normalMin == null && f.normalMax == null)) return "";
  const unit = f.unit ? ` ${f.unit}` : "";
  if (f.normalMin != null && f.normalMax != null) return `${f.normalMin} – ${f.normalMax}${unit}`;
  return f.normalMin != null ? `≥ ${f.normalMin}${unit}` : `≤ ${f.normalMax}${unit}`;
}

type DeskRecordLike = {
  structuredData?: unknown;
  abnormalKeys?: string[] | null;
  findingsSummary?: string | null;
  isAbnormal?: boolean | null;
  reportStatus?: string | null;
};

/** Full result text for reports: "Caries present: No · Missing teeth: 4 teeth (abnormal) — findings". */
export function deskResultText(desk: CustomDesk, r: DeskRecordLike | undefined | null): string {
  if (!r) return "Not done";
  const values = (r.structuredData ?? {}) as Record<string, string>;
  const abn = new Set(r.abnormalKeys ?? []);
  const parts = desk.fields
    .filter((f) => String(values[f.key] ?? "").trim())
    .map((f) =>
      f.type === "upload"
        ? `${f.label}: ${String(values[f.key]).split(",").filter(Boolean).length} attached`
        : `${f.label}: ${values[f.key]}${f.type === "number" && f.unit ? ` ${f.unit}` : ""}${abn.has(f.key) ? " (abnormal)" : ""}`
    );
  const findings = String(r.findingsSummary ?? "").trim();
  const text = [parts.join(" · "), findings].filter(Boolean).join(" — ");
  if (r.reportStatus === "REPORT_PENDING") return text ? `${text} (report pending)` : "Report pending";
  return text || (r.isAbnormal ? "Abnormal" : "Done");
}

/** Short text for the health card: "Normal", or the abnormal answers ("Missing teeth 4*"). */
export function deskCardText(desk: CustomDesk, r: DeskRecordLike | undefined | null): string {
  if (!r) return "Not done";
  if (r.reportStatus === "REPORT_PENDING") return "Pending";
  const values = (r.structuredData ?? {}) as Record<string, string>;
  if (!r.isAbnormal) {
    // owner 17-12-2026: a measured value (e.g. PFR 450) is printed as the value, not as "Normal"
    const nums = desk.fields.filter((f) => f.type === "number" && String(values[f.key] ?? "").trim() !== "");
    if (nums.length) {
      const t = nums.map((f) => `${nums.length > 1 ? `${f.label} ` : ""}${values[f.key]}${f.unit ? ` ${f.unit}` : ""}`).join(", ");
      return t.length > 22 ? t.slice(0, 21) + "…" : t;
    }
    return "Normal";
  }
  const abn = desk.fields.filter((f) => (r.abnormalKeys ?? []).includes(f.key) && values[f.key]);
  const t = abn.length ? abn.map((f) => `${f.label} ${values[f.key]}`).join(", ") : String(r.findingsSummary || "Abnormal").trim();
  return t.length > 22 ? t.slice(0, 21) + "…" : t;
}
