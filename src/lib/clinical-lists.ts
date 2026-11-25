// src/lib/clinical-lists.ts
// Standard starting lists (owner decision 25-11-2026: standard lists, editable later by Super Admin).
// Stored overrides live in system_settings under the keys below; these are the defaults.

export const PAST_HISTORY_NONE = "No significant history";

export const DEFAULT_PAST_HISTORY_ITEMS = [
  PAST_HISTORY_NONE,
  "Surgery",
  "Accident / injury",
  "Hospitalisation",
  "Allergy",
  "Occupational illness",
  "Other",
];

export const DEFAULT_COMORBIDITIES = [
  "Diabetes",
  "Hypertension",
  "Asthma / COPD",
  "Thyroid disorder",
  "Heart disease",
  "Epilepsy",
  "Tuberculosis",
  "Kidney disease",
  "Other",
];

export const LIST_SETTING_KEYS = {
  pastHistory: "list.past_history",
  comorbidities: "list.comorbidities",
} as const;

export type DurationUnit = "months" | "years";

export interface ComorbidityEntry {
  name: string;
  medicine: string;
  durationValue: number;
  durationUnit: DurationUnit;
}

export interface PastHistoryEntry {
  item: string;
  note?: string;
}

/** Human-readable summary, e.g. "Diabetes (Metformin 500 mg, 5 years); Hypertension (…)". */
export function comorbiditySummary(list: ComorbidityEntry[] | null | undefined): string {
  if (!list?.length) return "";
  return list
    .map((c) => `${c.name} (${c.medicine}, ${c.durationValue} ${c.durationValue === 1 ? c.durationUnit.replace(/s$/, "") : c.durationUnit})`)
    .join("; ");
}

export function pastHistorySummary(list: PastHistoryEntry[] | null | undefined): string {
  if (!list?.length) return "";
  return list.map((p) => (p.note ? `${p.item}: ${p.note}` : p.item)).join("; ");
}
