// src/lib/templates.ts
// Standard "normal" templates per desk (Phase 3C, owner decisions 26-11-2026):
//  - PRE-FILLED when a patient is opened (owner's choice). To keep records honest, every desk
//    marks pre-filled boxes as "template" until a person changes or confirms them, and the saved
//    record lists the fields that were still template text (templateFields).
//  - One set for all clients; editable by Super Admin and Office Doctor (/templates).
//  - Measurements (BP, pulse, SpO2, height, weight) and lab values are NEVER templated.
// The default wording below is a starting point for the doctor to edit.

export type TemplateDesk =
  | "VISION_SCREENING"
  | "FIELD_DOCTOR_EXAM"
  | "CHEST_XRAY"
  | "ECG"
  | "SPIROMETRY_PFT"
  | "AUDIOMETRY"
  | "OFFICE_DOCTOR_REVIEW";

export interface TemplateField {
  key: string;
  label: string;
  text: string;
}

export const TEMPLATE_DESKS: { desk: TemplateDesk; title: string; fields: TemplateField[] }[] = [
  {
    desk: "VISION_SCREENING",
    title: "Vision desk",
    fields: [
      { key: "visionDistRight", label: "Distance vision – Right", text: "6/6" },
      { key: "visionDistLeft", label: "Distance vision – Left", text: "6/6" },
      { key: "visionNearRight", label: "Near vision – Right", text: "N6" },
      { key: "visionNearLeft", label: "Near vision – Left", text: "N6" },
      { key: "colorVision", label: "Colour vision", text: "Normal" },
    ],
  },
  {
    desk: "FIELD_DOCTOR_EXAM",
    title: "Field doctor examination",
    fields: [
      { key: "entFinding", label: "ENT", text: "Normal" },
      { key: "oralFinding", label: "Oral", text: "Normal, Good Oral Hygiene" },
      { key: "headNeckFinding", label: "Head & Neck", text: "Normal, No Lymphadenopathy" },
      { key: "cvsFinding", label: "Cardiovascular (CVS)", text: "S1 S2 Normal, No Murmurs" },
      { key: "rsFinding", label: "Respiratory (RS / Lungs & Chest)", text: "Bilateral Vesicular Breath Sounds Clear" },
      { key: "abdomenFinding", label: "Abdomen", text: "Soft, No Organomegaly" },
      { key: "cnsFinding", label: "CNS / Reflexes", text: "Reflexes Intact, Normal" },
      { key: "musculoskeletal", label: "Spine & Musculoskeletal", text: "Spine and joints range of motion normal" },
      { key: "skinInspection", label: "Skin Inspection", text: "Normal, No occupational dermatosis" },
      { key: "herniaHydrocele", label: "Hernia / Hydrocele", text: "Absent" },
    ],
  },
  { desk: "CHEST_XRAY", title: "Chest X-Ray", fields: [{ key: "findingsSummary", label: "Findings", text: "Both lung fields clear. Cardiac shadow and costophrenic angles normal. No active lesion seen." }] },
  { desk: "ECG", title: "ECG", fields: [{ key: "findingsSummary", label: "Findings", text: "Normal sinus rhythm. No ST-T changes. Within normal limits." }] },
  { desk: "SPIROMETRY_PFT", title: "Spirometry (PFT)", fields: [{ key: "findingsSummary", label: "Findings", text: "Normal spirometry. No obstructive or restrictive pattern." }] },
  { desk: "AUDIOMETRY", title: "Audiometry", fields: [{ key: "findingsSummary", label: "Findings", text: "Bilateral hearing within normal limits." }] },
  {
    desk: "OFFICE_DOCTOR_REVIEW",
    title: "Office doctor remarks (only for tests done and not abnormal)",
    fields: [
      { key: "vitalsRemark", label: "Vitals / Physical Exam Remark", text: "Normal" },
      { key: "labRemark", label: "Pathology Lab / Blood Remark", text: "Normal" },
      { key: "xrayRemark", label: "Chest X-Ray Remark", text: "Normal" },
      { key: "pftRemark", label: "Spirometry (PFT) Remark", text: "Normal" },
      { key: "audioRemark", label: "Audiometry Hearing Remark", text: "Normal" },
    ],
  },
];

export type NormalTemplates = Record<TemplateDesk, Record<string, string>>;
export const TEMPLATE_SETTING_KEY = "templates.normal.v1";

export function defaultTemplates(): NormalTemplates {
  return Object.fromEntries(TEMPLATE_DESKS.map((d) => [d.desk, Object.fromEntries(d.fields.map((f) => [f.key, f.text]))])) as NormalTemplates;
}

/** Saved wording over the defaults; unknown desks/fields are ignored, empty saved text = no template. */
export function mergeTemplates(stored: unknown): NormalTemplates {
  const out = defaultTemplates();
  if (!stored || typeof stored !== "object") return out;
  for (const d of TEMPLATE_DESKS) {
    const s = (stored as Record<string, unknown>)[d.desk];
    if (!s || typeof s !== "object") continue;
    for (const f of d.fields) {
      const v = (s as Record<string, unknown>)[f.key];
      if (typeof v === "string") out[d.desk][f.key] = v.trim();
    }
  }
  return out;
}

export const templateKeysFor = (desk: TemplateDesk) => TEMPLATE_DESKS.find((d) => d.desk === desk)?.fields.map((f) => f.key) ?? [];

/** Keeps only real template field names for this desk (what the server stores as templateFields). */
export function cleanTemplateFields(desk: TemplateDesk, fields: unknown): string[] {
  const allowed = new Set(templateKeysFor(desk));
  return Array.isArray(fields) ? Array.from(new Set(fields.filter((f): f is string => typeof f === "string" && allowed.has(f)))) : [];
}
