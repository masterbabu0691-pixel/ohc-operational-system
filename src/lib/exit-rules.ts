// src/lib/exit-rules.ts
// Shared by the Exit desk, the coordinator's live station board and the shift monitoring view (0027),
// so all three agree on what "pending" and "absconded" mean.
import { loadCms } from "@/lib/cms-store";
import { NAMEABLE_STATIONS, stationName } from "@/lib/cms";
import { loadDesksConfig } from "@/lib/desk-store";
import { POST_CAMP_STATIONS } from "@/lib/station-routing";

export const DONE_STATES = new Set(["COMPLETED", "SKIPPED", "NA"]);

/** Fixed display order of stations on the board (unknown stations are appended). */
export const STATION_ORDER = [
  "REGISTRATION",
  "VITALS_ANTHROPOMETRY",
  "NURSING_STATION",
  "VISION_SCREENING",
  "PHLEBOTOMY",
  "PATHOLOGY_LAB",
  "CHEST_XRAY",
  "ECG",
  "SPIROMETRY_PFT",
  "AUDIOMETRY",
  "FIELD_DOCTOR_EXAM",
  "DOCTOR_EXAMINATION",
  "OFFICE_DOCTOR_REVIEW",
];

// Owner's camp model (25-11-2026): only IN-CAMP stations can make someone ESCAPED.
// Post-camp work (laboratory, office doctor review & sign-off, MRD) happens after the camp day.
// Desks added in settings follow their own timing: PRE camp (paperwork) and POST camp never count.
export async function notRequiredBeforeExit(): Promise<{ codes: Set<string>; names: Map<string, string> }> {
  const { desks } = await loadDesksConfig();
  const codes = new Set<string>(POST_CAMP_STATIONS);
  for (const d of desks) if (d.timing !== "DURING") codes.add(d.code);
  // Shown names: built-in desks as named in Lists & Content, plus desks added in settings.
  const content = await loadCms();
  const names = new Map<string, string>(NAMEABLE_STATIONS.map((st) => [st.station as string, stationName(content, st.station)]));
  for (const d of desks) names.set(d.code, d.name);
  return { codes, names };
}
