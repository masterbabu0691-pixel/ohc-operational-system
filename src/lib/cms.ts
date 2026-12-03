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
  /** Report email to the client. Placeholders: {client} {camp} {signed} {total} {pending} {link} {validTill} {newList} */
  email: { subject: string; body: string; updateSubject: string; updateBody: string; linkDays: number };
  /** 0027: duty shifts picked at reception; aliases = how client files write them ("C", "3", "III", "NIGHT"). */
  dutyShifts: { name: string; aliases: string[] }[];
  /** 0027: employee types (Permanent / Contract …) set per file in the Excel converter. */
  employeeTypes: string[];
  /** 0027: Excel converter – what a cell in a test column means. "NO …" / "NOT …" is always "not required". */
  converterWords: { positive: string[]; negative: string[]; done: string[]; pending: string[] };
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
  email: {
    subject: "Medical examination reports – {client} – {camp}",
    body: [
      "Dear Sir / Madam,",
      "",
      "Please find attached the camp report (Excel) for {camp}.",
      "",
      "Signed reports: {signed} of {total} employees ({pending} still pending).",
      "",
      "Download all employee reports (PDF) here – the link always gives the latest signed reports and works until {validTill}:",
      "{link}",
      "",
      "Regards,",
      "Vyora Healthcare Pvt. Ltd.",
    ].join("\n"),
    updateSubject: "Updated medical reports – {client} – {camp}",
    updateBody: [
      "Dear Sir / Madam,",
      "",
      "More reports for {camp} are now signed:",
      "{newList}",
      "",
      "Signed reports: {signed} of {total} employees. The updated Excel is attached.",
      "",
      "Download all signed reports (PDF), valid until {validTill}:",
      "{link}",
      "",
      "Regards,",
      "Vyora Healthcare Pvt. Ltd.",
    ].join("\n"),
    linkDays: 7,
  },
  dutyShifts: [
    { name: "1st Shift", aliases: ["1", "I", "A", "1ST", "FIRST", "MORNING", "SHIFT A", "A SHIFT"] },
    { name: "2nd Shift", aliases: ["2", "II", "B", "2ND", "SECOND", "EVENING", "SHIFT B", "B SHIFT"] },
    { name: "Night Shift", aliases: ["3", "III", "C", "3RD", "THIRD", "NIGHT", "SHIFT C", "C SHIFT", "3RD SHIFT"] },
    { name: "General", aliases: ["G", "GEN", "GENERAL", "DAY", "GENERAL SHIFT", "G SHIFT"] },
  ],
  employeeTypes: ["Permanent", "Contract", "Trainee", "Apprentice"],
  converterWords: {
    positive: ["Y", "YES", "TRUE", "1", "REQUIRED", "REQ", "✓", "✔", "TICK", "OK"],
    negative: ["N", "NO", "FALSE", "0", "NOT REQUIRED", "NOT REQ", "NONE", "NIL", "NA", "N/A", "-", "--", "NO NEED", "NOT APPLICABLE"],
    done: ["DONE", "COMPLETED", "COMPLETE", "ALREADY DONE", "DONE ALREADY"],
    pending: ["PENDING", "TO DO", "TODO", "DUE"],
  },
};

/** The shift name for a value from a client file or reception ("C", "night", "3rd Shift") – or null. */
export function matchShift(content: Pick<CmsContent, "dutyShifts">, raw: unknown): string | null {
  const v = String(raw ?? "").toUpperCase().replace(/\s+/g, " ").trim();
  if (!v) return null;
  const key = (x: string) => x.toUpperCase().replace(/[^A-Z0-9]/g, "");
  for (const sh of content.dutyShifts) if (key(sh.name) === key(v) || sh.aliases.some((a) => key(a) === key(v))) return sh.name;
  return null;
}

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
    email: (() => {
      const em = (s.email && typeof s.email === "object" ? s.email : {}) as Record<string, unknown>;
      const days = Math.round(Number(em.linkDays));
      const body = (v: unknown, d: string) => String(v ?? "").replace(/\r\n/g, "\n").trim().slice(0, 4000) || d;
      return {
        subject: clean(em.subject, 150) || DEFAULT_CMS.email.subject,
        body: body(em.body, DEFAULT_CMS.email.body),
        updateSubject: clean(em.updateSubject, 150) || DEFAULT_CMS.email.updateSubject,
        updateBody: body(em.updateBody, DEFAULT_CMS.email.updateBody),
        linkDays: Number.isFinite(days) && days >= 1 && days <= 90 ? days : DEFAULT_CMS.email.linkDays,
      };
    })(),
    dutyShifts: (() => {
      const raw = Array.isArray(s.dutyShifts) ? (s.dutyShifts as { name?: unknown; aliases?: unknown }[]) : [];
      const seen = new Set<string>();
      const out = raw
        .map((x) => ({ name: clean(x?.name, 30), aliases: cleanList(x?.aliases, [], 20) }))
        .filter((x) => x.name && !seen.has(x.name.toLowerCase()) && seen.add(x.name.toLowerCase()));
      return out.length ? out.slice(0, 12) : DEFAULT_CMS.dutyShifts.map((x) => ({ ...x, aliases: [...x.aliases] }));
    })(),
    employeeTypes: cleanList(s.employeeTypes, DEFAULT_CMS.employeeTypes, 20),
    converterWords: (() => {
      const w = (s.converterWords && typeof s.converterWords === "object" ? s.converterWords : {}) as Record<string, unknown>;
      return {
        positive: cleanList(w.positive, DEFAULT_CMS.converterWords.positive, 40),
        negative: cleanList(w.negative, DEFAULT_CMS.converterWords.negative, 40),
        done: cleanList(w.done, DEFAULT_CMS.converterWords.done, 40),
        pending: cleanList(w.pending, DEFAULT_CMS.converterWords.pending, 40),
      };
    })(),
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
  for (const k of ["subject", "body", "updateSubject", "updateBody", "linkDays"] as const) {
    if (String(before.email[k]) !== String(after.email[k])) out.push(k === "linkDays" ? `Email link valid: ${before.email.linkDays} → ${after.email.linkDays} days` : `Email ${k} changed`);
  }
  if (JSON.stringify(before.dutyShifts) !== JSON.stringify(after.dutyShifts)) out.push(`Duty shifts: ${after.dutyShifts.map((x) => x.name).join(", ")}`);
  listDiff("Employee types", before.employeeTypes, after.employeeTypes);
  if (JSON.stringify(before.converterWords) !== JSON.stringify(after.converterWords)) out.push("Converter words changed");
  for (const st of NAMEABLE_STATIONS) {
    const a = before.stationNames[st.station], b = after.stationNames[st.station];
    if (a?.label !== b?.label || a?.short !== b?.short) out.push(`Desk ${st.station}: "${a?.label}/${a?.short}" → "${b?.label}/${b?.short}"`);
  }
  return out;
}

/** Fills {placeholders} in an email template. */
export function fillTemplate(t: string, vars: Record<string, string | number>): string {
  return t.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m));
}
