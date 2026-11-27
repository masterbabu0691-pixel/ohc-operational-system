// src/lib/specialist-config.ts
// Specialist sign-off configuration (owner decisions 27-11-2026), editable by Super Admin without code:
//  - the list of specialties (Pulmonologist, ENT, ...; Radiologist kept for future in-house X-ray);
//  - which test (desk) can need which specialty, and WHERE the signature block goes on that
//    test's report (default bottom-right; Super Admin can change it per test, for all clients).
// Which tests a CLIENT needs signed, and by whom, is set per client (clients.specialist_defaults)
// with a per-camp override (camps.specialist_assignments).
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { systemSettings } from "@/db/schema";
import { loadDesksConfig } from "@/lib/desk-store";

export const SPECIALIST_CONFIG_KEY = "specialist.config.v1";

export const SIGN_POSITIONS = ["bottom-right", "bottom-left", "bottom-center", "top-right", "top-left"] as const;
export type SignPosition = (typeof SIGN_POSITIONS)[number];

/** Desks whose results a specialist can sign. Vision has no uploaded file: a report page is generated. */
export const SIGNABLE_STATIONS: { station: string; label: string }[] = [
  { station: "SPIROMETRY_PFT", label: "PFT (Spirometry)" },
  { station: "AUDIOMETRY", label: "Audiometry" },
  { station: "ECG", label: "ECG" },
  { station: "VISION_SCREENING", label: "Vision" },
  { station: "CHEST_XRAY", label: "Chest X-Ray" },
];

export interface SpecialistRule {
  station: string;
  specialty: string;
  position: SignPosition;
}
export interface SpecialistConfig {
  specialties: string[];
  rules: SpecialistRule[];
}

export const DEFAULT_SPECIALIST_CONFIG: SpecialistConfig = {
  specialties: ["Pulmonologist", "ENT Specialist", "Cardiologist / Physician", "Ophthalmologist", "Radiologist"],
  rules: [
    { station: "SPIROMETRY_PFT", specialty: "Pulmonologist", position: "bottom-right" },
    { station: "AUDIOMETRY", specialty: "ENT Specialist", position: "bottom-right" },
    { station: "ECG", specialty: "Cardiologist / Physician", position: "bottom-right" },
    { station: "VISION_SCREENING", specialty: "Ophthalmologist", position: "bottom-right" },
  ],
};

/** `extraStations`: desks added in settings that take reports (they can need a specialist too). */
export function mergeSpecialistConfig(stored: unknown, extraStations: readonly { station: string }[] = []): SpecialistConfig {
  const out: SpecialistConfig = { specialties: [...DEFAULT_SPECIALIST_CONFIG.specialties], rules: DEFAULT_SPECIALIST_CONFIG.rules.map((r) => ({ ...r })) };
  if (!stored || typeof stored !== "object") return out;
  const s = stored as Partial<SpecialistConfig>;
  if (Array.isArray(s.specialties)) {
    const list = s.specialties.filter((x): x is string => typeof x === "string" && x.trim().length > 0).map((x) => x.trim());
    if (list.length) out.specialties = Array.from(new Set(list));
  }
  if (Array.isArray(s.rules)) {
    const stations = new Set([...SIGNABLE_STATIONS, ...extraStations].map((x) => x.station));
    const rules = s.rules
      .filter((r): r is SpecialistRule => Boolean(r && typeof r.station === "string" && stations.has(r.station) && typeof r.specialty === "string"))
      .map((r) => ({ station: r.station, specialty: r.specialty.trim(), position: (SIGN_POSITIONS as readonly string[]).includes(r.position) ? r.position : "bottom-right" }));
    // one rule per station
    const seen = new Set<string>();
    out.rules = rules.filter((r) => (seen.has(r.station) ? false : (seen.add(r.station), true)));
  }
  return out;
}

/** Built-in signable desks + desks added in settings that take a report (active). */
export async function signableStations(): Promise<{ station: string; label: string }[]> {
  const { desks } = await loadDesksConfig();
  return [...SIGNABLE_STATIONS, ...desks.filter((d) => d.active && d.allowReport).map((d) => ({ station: d.code as string, label: d.name }))];
}

export async function loadSpecialistConfig(): Promise<SpecialistConfig> {
  const [row, extra] = await Promise.all([
    db.select({ value: systemSettings.value }).from(systemSettings).where(eq(systemSettings.key, SPECIALIST_CONFIG_KEY)).limit(1),
    signableStations(),
  ]);
  return mergeSpecialistConfig(row[0]?.value, extra);
}

export const stationLabel = (station: string) => SIGNABLE_STATIONS.find((s) => s.station === station)?.label ?? station.replace(/_/g, " ");

/** Labels including desks added in settings (for messages). */
export async function stationLabeller(): Promise<(station: string) => string> {
  const all = await signableStations();
  const { desks } = await loadDesksConfig();
  return (station) => all.find((s) => s.station === station)?.label ?? desks.find((d) => d.code === station)?.name ?? station.replace(/_/g, " ");
}
