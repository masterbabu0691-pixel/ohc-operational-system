// src/lib/signoff-check.ts
// One-click final sign-off (owner 16-12-2026): which employees are "normal" and may be signed FIT in one click.
//   ready      = every test done / not applicable, nothing waiting, and no abnormal flag except the MINOR ones
//                (the minor-flag list is a Super Admin setting – default empty = strict)
//   manual     = at least one abnormal flag that is not minor → the doctor verifies as before
//   not_ready  = something is still waiting (test pending, report pending, lab values missing)
//   signed     = already signed
// Pure: works on the same data as the printed summary, so "normal" means what the report shows.
import type { SummaryData } from "@/lib/summary-report";

export const SIGNOFF_CONFIG_KEY = "signoff.config.v1";

export interface SignoffConfig {
  /** Abnormal flags that still allow a one-click FIT (labels as shown in the check, e.g. "BMI"). */
  minorFlags: string[];
}

export function normalizeSignoffConfig(v: unknown): SignoffConfig {
  const raw = (v && typeof v === "object" ? (v as { minorFlags?: unknown }).minorFlags : null) ?? [];
  const list = Array.isArray(raw) ? raw : [];
  const seen = new Set<string>();
  const minorFlags: string[] = [];
  for (const x of list) {
    const t = String(x ?? "").trim().slice(0, 60);
    if (t && !seen.has(t.toLowerCase())) {
      seen.add(t.toLowerCase());
      minorFlags.push(t);
    }
  }
  return { minorFlags };
}

/** Flags every camp can raise (suggestions in the Super Admin list; lab parameters / desks are added from data). */
export const STANDARD_FLAGS = ["BMI", "Blood Pressure", "Heart Rate", "SpO2", "Vision", "Colour Vision", "Co-morbidity", "Urine"] as const;

export type SignoffState = "ready" | "manual" | "not_ready" | "signed";

export interface SignoffCheck {
  state: SignoffState;
  /** Abnormal items found (each a label). */
  flags: string[];
  /** Flags that block a one-click sign (= flags not in the minor list). */
  majorFlags: string[];
  /** Why it is not ready yet. */
  waiting: string[];
  /** Tests not done that are signed as BLANKS (only for clients with "sign even if a test was not done"). */
  blanks: string[];
}

/** Stations that are not tests of the employee (the sign-off itself, reception, nurse vitals). */
const NOT_A_TEST = new Set(["REGISTRATION", "OFFICE_DOCTOR_REVIEW", "DOCTOR_EXAMINATION", "NURSING_STATION", "VITALS_ANTHROPOMETRY", "PHLEBOTOMY"]);

// Strict on purpose: words like "absent" or "soft" can be part of an abnormal finding ("absent breath sounds"),
// so only clear normal words count; anything else goes to the doctor.
const NORMALISH = /^\s*(normal|nad|n\.?a\.?d\.?|wnl|within normal limits?|no abnormality( detected)?|clear|healthy|nil|none)\s*\.?\s*$/i;
const empty = (v: string | null | undefined) => !v || /^[\s–\-–]*$/.test(v) || /^not (recorded|examined|tested)$/i.test(v.trim());
const looksNormal = (v: string) => NORMALISH.test(v) && !/abnormal/i.test(v);

function num(v: string | undefined): number | null {
  const m = String(v ?? "").match(/-?\d+(\.\d+)?/);
  return m ? Number(m[0]) : null;
}

/** 6/6 · 6/9 and N6 · N8 count as normal (same as the vision desks). */
function visionFlag(value: string): boolean {
  const parts = value.match(/(6\/\d+|N\d+|Less than [^·]+)/gi) ?? [];
  return parts.some((p) => !/^(6\/6|6\/9|N6|N8)$/i.test(p.trim()));
}

export function checkForOneClick(
  s: SummaryData,
  opts: {
    arrivals: Record<string, string>;
    minorFlags: string[];
    /** Normal template texts of the field doctor exam (current + default): kept as-is = normal. */
    normalTexts?: string[];
    /** Client allows signing with tests not done (they print blank). */
    allowNotDone?: boolean;
  },
): SignoffCheck {
  const flags: string[] = [];
  const add = (f: string) => {
    if (!flags.includes(f)) flags.push(f);
  };
  const waiting: string[] = [];
  const blanks: string[] = [];

  if (s.signed) return { state: "signed", flags: [], majorFlags: [], waiting: [], blanks: [] };

  // ---- waiting: every test of the person done or not applicable
  for (const st of s.xl.myStations) {
    if (NOT_A_TEST.has(st)) continue;
    const a = opts.arrivals[st];
    if (a === "PENDING" || a === "ARRIVED") (opts.allowNotDone ? blanks : waiting).push(st);
  }
  const labNotDone = opts.allowNotDone && blanks.includes("PATHOLOGY_LAB");
  for (const d of s.diagnostics) {
    if (d.value === "Report pending") waiting.push(`${d.label}: report pending`);
  }
  if (s.lab && !labNotDone) {
    const missing = s.lab.filter((r) => r.value === "–" || r.value === "Not done");
    // no lab result at all (one "Lab" placeholder row) vs. some values missing
    if (missing.length === 1 && missing[0].label === "Lab") waiting.push("Lab: results not received");
    else if (missing.length) waiting.push(`Lab: ${missing.map((r) => r.label).join(", ")} missing`);
  }

  // ---- abnormal flags
  const person = Object.fromEntries(s.person.map((r) => [r.label, r.value]));
  const bmi = num(person["BMI"]);
  if (bmi !== null && (bmi < 18.5 || bmi >= 25)) add("BMI");
  const vit = Object.fromEntries(s.vitals.map((r) => [r.label, r.value]));
  const bp = String(vit["Blood Pressure"] ?? "").match(/(\d{2,3})\s*\/\s*(\d{2,3})/);
  if (bp) {
    const [sys, dia] = [Number(bp[1]), Number(bp[2])];
    if (sys >= 140 || dia >= 90 || sys < 90 || dia < 60) add("Blood Pressure");
  }
  const hr = num(vit["Heart Rate"]);
  if (hr !== null && (hr < 50 || hr > 100)) add("Heart Rate");
  const spo2 = num(vit["SpO2"]);
  if (spo2 !== null && spo2 < 95) add("SpO2");
  for (const r of s.vision ?? []) {
    if (r.label === "Colour Vision") {
      if (!empty(r.value) && !/^normal$/i.test(r.value.trim())) add("Colour Vision");
    } else if (visionFlag(r.value)) add("Vision");
  }
  const normalTexts = new Set((opts.normalTexts ?? []).map((t) => t.trim().toLowerCase()).filter(Boolean));
  for (const r of s.exam) {
    if (!empty(r.value) && !looksNormal(r.value) && !normalTexts.has(r.value.trim().toLowerCase())) add(r.label);
  }
  if (s.history.hasComorbidity) add("Co-morbidity");
  for (const r of s.lab ?? []) if (r.abnormal) add(r.label);
  if (s.urine && s.urine !== "Normal") add("Urine");
  for (const d of s.diagnostics) if (d.abnormal) add(d.label);
  for (const d of s.desks) if (d.abnormal) add(d.label);

  const minor = new Set(opts.minorFlags.map((x) => x.trim().toLowerCase()));
  const majorFlags = flags.filter((f) => !minor.has(f.toLowerCase()));
  const state: SignoffState = waiting.length ? "not_ready" : majorFlags.length ? "manual" : "ready";
  return { state, flags, majorFlags, waiting, blanks };
}
