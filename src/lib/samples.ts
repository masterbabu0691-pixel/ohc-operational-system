// src/lib/samples.ts
// Phlebotomy samples added by Super Admin (Stool, Sputum, …) — owner decision 27-11-2026.
// Blood and Urine stay built in (their own columns). Pure (DB-free).
// Storage: system_settings["samples.config.v1"]; per person: employees.extra_samples {key: ISO time}.

import { KIT_FORMATS, type KitFormat } from "@/lib/kit-barcode";

export const SAMPLES_CONFIG_KEY = "samples.config.v1";

export const SAMPLE_MODES = ["AT_DESK", "DROP_SCAN"] as const;
export type SampleMode = (typeof SAMPLE_MODES)[number];
export const SAMPLE_MODE_LABELS: Record<SampleMode, string> = {
  AT_DESK: "Collected at the desk",
  DROP_SCAN: "Dropped later – scan to verify",
};

export interface SampleDef {
  key: string;
  name: string;
  mode: SampleMode;
  /** Lab tests (service codes) that need this sample; a patient needs it when one is in the package. */
  serviceCodes: string[];
  active: boolean;
}
export interface SamplesConfig {
  samples: SampleDef[];
  /** Lab kit barcode format accepted at phlebotomy (owner 09-12-2026). Default: any format (labs differ). */
  kitFormat: KitFormat;
}

const RESERVED = new Set(["blood", "urine", "special"]);
const clean = (v: unknown, max = 60) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max);

function keyFromName(name: string, used: Set<string>) {
  let k = clean(name).toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 30) || "sample";
  if (/^[0-9]/.test(k)) k = `s_${k}`;
  const base = k;
  for (let i = 2; used.has(k) || RESERVED.has(k); i++) k = `${base}_${i}`;
  used.add(k);
  return k;
}

/** Cleans the list from untrusted input; existing keys are kept (stored results stay linked). */
export function normalizeSamplesConfig(stored: unknown): SamplesConfig {
  const list = stored && typeof stored === "object" && Array.isArray((stored as SamplesConfig).samples) ? (stored as SamplesConfig).samples : [];
  const used = new Set<string>();
  const names = new Set<string>();
  const samples: SampleDef[] = [];
  for (const raw of list) {
    if (!raw || typeof raw !== "object") continue;
    const r = raw as unknown as Record<string, unknown>;
    const name = clean(r.name);
    if (!name || names.has(name.toLowerCase()) || /^(blood|urine)$/i.test(name)) continue;
    names.add(name.toLowerCase());
    const wanted = typeof r.key === "string" && /^[a-z][a-z0-9_]{0,39}$/.test(r.key) && !used.has(r.key) && !RESERVED.has(r.key) ? r.key : null;
    if (wanted) used.add(wanted);
    samples.push({
      key: wanted ?? keyFromName(name, used),
      name,
      mode: r.mode === "AT_DESK" ? "AT_DESK" : "DROP_SCAN",
      serviceCodes: Array.isArray(r.serviceCodes) ? Array.from(new Set(r.serviceCodes.map((c) => clean(c, 60).toUpperCase()).filter(Boolean))) : [],
      active: r.active === undefined ? true : Boolean(r.active),
    });
  }
  const kf = stored && typeof stored === "object" ? (stored as { kitFormat?: unknown }).kitFormat : undefined;
  return { samples: samples.slice(0, 20), kitFormat: (KIT_FORMATS as readonly unknown[]).includes(kf) ? (kf as KitFormat) : "ANY" };
}

/** Keys of the added samples this patient needs (from the lab tests in their package). */
export function neededSampleKeys(config: SamplesConfig, packageServiceCodes: readonly string[]): string[] {
  const codes = new Set(packageServiceCodes.map((c) => c.toUpperCase()));
  return config.samples.filter((s) => s.active && s.serviceCodes.some((c) => codes.has(c))).map((s) => s.key);
}

/** Phlebotomy is complete when blood, urine, the special tube (if needed) and every needed added sample are in. */
export function phleboComplete(p: {
  bloodCollected: boolean | null;
  urineCollected: boolean | null;
  specialContainerRequired?: boolean | null;
  specialContainerCollected?: boolean | null;
  extraSamples?: Record<string, string> | null;
  neededSamples?: readonly string[];
}): boolean {
  const extra = p.extraSamples ?? {};
  return (
    Boolean(p.bloodCollected) &&
    Boolean(p.urineCollected) &&
    (!p.specialContainerRequired || Boolean(p.specialContainerCollected)) &&
    (p.neededSamples ?? []).every((k) => Boolean(extra[k]))
  );
}
