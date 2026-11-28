// src/lib/cms.ts
// "Lists & Content" (owner rule 27-11-2026: Super Admin edits everything, with logs).
// One settings object with built-in defaults; Super Admin changes it from /admin/content.
// Pure (DB-free). Storage: system_settings["cms.content.v1"].
import { DEFAULT_COMORBIDITIES, DEFAULT_PAST_HISTORY_ITEMS, PAST_HISTORY_NONE } from "@/lib/clinical-lists";

export const CMS_KEY = "cms.content.v1";

export const FITNESS_KEYS = ["FIT", "FIT_WITH_CONDITION", "TEMPORARILY_UNFIT_FOLLOW_UP", "UNFIT"] as const;
export type FitnessKey = (typeof FITNESS_KEYS)[number];

/** Built-in desks whose shown name can be changed (the desk itself stays). */
export const NAMEABLE_STATIONS = [
  { station: "CHEST_XRAY", label: "Chest X-Ray", short: "X-Ray" },
  { station: "ECG", label: "ECG", short: "ECG" },
  { station: "SPIROMETRY_PFT", label: "PFT (Spirometry)", short: "PFT" },
  { station: "AUDIOMETRY", label: "Audiometry", short: "Audio" },
  { station: "VISION_SCREENING", label: "Vision Screening", short: "Vision" },
  { station: "VITALS_ANTHROPOMETRY", label: "Vitals & Anthropometry", short: "Vitals" },
  { station: "NURSING_STATION", label: "Nursing Station", short: "Nurse" },
  { station: "PHLEBOTOMY", label: "Phlebotomy", short: "Phlebotomy" },
  { station: "PATHOLOGY_LAB", label: "Pathology Lab", short: "Lab" },
  { station: "FIELD_DOCTOR_EXAM", label: "Field Doctor Exam", short: "Doctor" },
  { station: "OFFICE_DOCTOR_REVIEW", label: "Office Doctor Review", short: "Sign-off" },
] as const;

export interface CmsContent {
  pastHistory: string[];
  comorbidities: string[];
  fitnessLabels: Record<FitnessKey, string>;
  texts: { summaryTitle: string; cardTitle: string; cardSubtitle: string; ohcNote: string };
  /** station -> { label (reports, board), short (health card) } */
  stationNames: Record<string, { label: string; short: string }>;
}

export const DEFAULT_CMS: CmsContent = {
  pastHistory: [...DEFAULT_PAST_HISTORY_ITEMS],
  comorbidities: [...DEFAULT_COMORBIDITIES],
  fitnessLabels: {
    FIT: "FIT",
    FIT_WITH_CONDITION: "FIT WITH CONDITION",
    TEMPORARILY_UNFIT_FOLLOW_UP: "TEMPORARILY UNFIT – FOLLOW UP",
    UNFIT: "UNFIT",
  },
  texts: {
    summaryTitle: "MEDICAL EXAMINATION REPORT",
    cardTitle: "OCCUPATIONAL HEALTH",
    cardSubtitle: "MEDICAL EXAMINATION CARD",
    ohcNote: "For OHC Use Only",
  },
  stationNames: Object.fromEntries(NAMEABLE_STATIONS.map((s) => [s.station, { label: s.label, short: s.short }])),
};

const clean = (v: unknown, max: number) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max);

function cleanList(v: unknown, fallback: string[], max = 40): string[] {
  if (!Array.isArray(v)) return [...fallback];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const x of v) {
    const t = clean(x, 60);
    if (!t || seen.has(t.toLowerCase())) continue;
    seen.add(t.toLowerCase());
    out.push(t);
  }
  return out.length ? out.slice(0, max) : [...fallback];
}

/** Stored (or untrusted) content -> full content; anything missing or empty falls back to the default. */
export function normalizeCms(stored: unknown, legacy?: { pastHistory?: unknown; comorbidities?: unknown }): CmsContent {
  const s = (stored && typeof stored === "object" ? stored : {}) as Partial<Record<keyof CmsContent, unknown>>;
  const pastHistory = cleanList(s.pastHistory ?? legacy?.pastHistory, DEFAULT_CMS.pastHistory);
  // "No significant history" must stay first (the field doctor's quick "nothing" choice).
  const ph = [PAST_HISTORY_NONE, ...pastHistory.filter((x) => x.toLowerCase() !== PAST_HISTORY_NONE.toLowerCase())];
  const fl = (s.fitnessLabels && typeof s.fitnessLabels === "object" ? s.fitnessLabels : {}) as Record<string, unknown>;
  const tx = (s.texts && typeof s.texts === "object" ? s.texts : {}) as Record<string, unknown>;
  const sn = (s.stationNames && typeof s.stationNames === "object" ? s.stationNames : {}) as Record<string, { label?: unknown; short?: unknown }>;
  return {
    pastHistory: ph,
    comorbidities: cleanList(s.comorbidities ?? legacy?.comorbidities, DEFAULT_CMS.comorbidities),
    fitnessLabels: Object.fromEntries(FITNESS_KEYS.map((k) => [k, clean(fl[k], 40) || DEFAULT_CMS.fitnessLabels[k]])) as Record<FitnessKey, string>,
    texts: {
      summaryTitle: clean(tx.summaryTitle, 60) || DEFAULT_CMS.texts.summaryTitle,
      cardTitle: clean(tx.cardTitle, 40) || DEFAULT_CMS.texts.cardTitle,
      cardSubtitle: clean(tx.cardSubtitle, 40) || DEFAULT_CMS.texts.cardSubtitle,
      ohcNote: clean(tx.ohcNote, 40) || DEFAULT_CMS.texts.ohcNote,
    },
    stationNames: Object.fromEntries(
      NAMEABLE_STATIONS.map((st) => [
        st.station,
        {
          label: clean(sn[st.station]?.label, 40) || st.label,
          short: clean(sn[st.station]?.short, 12) || st.short,
        },
      ])
    ),
  };
}

/** Fitness wording with the Super Admin's names. */
export function fitnessText(content: CmsContent, f: string | null | undefined): string {
  if (!f) return "";
  return content.fitnessLabels[f as FitnessKey] ?? f.replace(/_/g, " ");
}

/** Shown name of a built-in desk (falls back to the code with spaces). */
export function stationName(content: CmsContent, station: string, kind: "label" | "short" = "label"): string {
  return content.stationNames[station]?.[kind] ?? station.replace(/_/g, " ");
}

/** Short "what changed" list between two versions (for the change history). */
export function cmsDiff(before: CmsContent, after: CmsContent): string[] {
  const out: string[] = [];
  const listDiff = (name: string, a: string[], b: string[]) => {
    const added = b.filter((x) => !a.includes(x));
    const removed = a.filter((x) => !b.includes(x));
    if (added.length) out.push(`${name}: added ${added.join(", ")}`);
    if (removed.length) out.push(`${name}: removed ${removed.join(", ")}`);
    if (!added.length && !removed.length && a.join("|") !== b.join("|")) out.push(`${name}: order changed`);
  };
  listDiff("Past history", before.pastHistory, after.pastHistory);
  listDiff("Co-morbidities", before.comorbidities, after.comorbidities);
  for (const k of FITNESS_KEYS) if (before.fitnessLabels[k] !== after.fitnessLabels[k]) out.push(`Fitness "${k}": "${before.fitnessLabels[k]}" → "${after.fitnessLabels[k]}"`);
  for (const k of Object.keys(after.texts) as (keyof CmsContent["texts"])[]) {
    if (before.texts[k] !== after.texts[k]) out.push(`Text ${k}: "${before.texts[k]}" → "${after.texts[k]}"`);
  }
  for (const st of NAMEABLE_STATIONS) {
    const a = before.stationNames[st.station], b = after.stationNames[st.station];
    if (a?.label !== b?.label || a?.short !== b?.short) out.push(`Desk ${st.station}: "${a?.label}/${a?.short}" → "${b?.label}/${b?.short}"`);
  }
  return out;
}
